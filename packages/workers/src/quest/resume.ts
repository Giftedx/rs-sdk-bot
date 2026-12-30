// What a quest sweep does with the journal state that it finds at entry. Quest varps never reach the client
// (packages/core/src/quest-status.ts), so a run that ended mid-quest leaves a started journal and nothing else. A generated
// quest script starts at its first step, and the NPC of that step no longer says the text that the step waits for: the
// restart fails the same way on every login (live: "fail talk squire 1" after "fail talk thurgo pie").
// A quest in QUEST_RESUME reads its stage from the journal text and starts the script at that stage (q.stageFrom in
// scripts/generated/quest-lib.ts). A quest in SELF_RESUME reads the started journal in its own script or sweep branch.
// Any other started quest ends at entry with a named refusal, and the planner does not choose it for that account.
import { mazeRoom } from './melzar-maze';
import { castsFaladorExit } from './troll-rocks';
import { journalText } from '../../../core/src/quest-journal';
import { mealIds } from '../../../core/src/meals';
import { inUpassMain, passStep, UPASS_ENTRIES, UPASS_ITEM, upassEntry, type UpassEntry } from './upass-resume';
import { barbarianOutpost, OUTPOST_WEST } from './horror';
import { regicideGathers, regicidePart } from './regicide-place';
import { onKaramja } from '../../../core/src/spawn-index';
import { elenaPlace, ernestPlace } from './closed-rooms';
import { blackknightInPlace, blackknightJournalStage, blackknightSpent, FORTRESS_FRONT } from './fortress';
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { mineEndRoom, onTreusFloor, treusCovered } from './treus';
import { ahoyJournalStage, ahoyResumeInPlace } from './ahoy';
import { mdaughterJournalStage, mdaughterResumeInPlace } from './mdaughter';
import { BARCRAWL_CARD, BARCRAWL_TELEPORT_BARS, SCORPION_CAGES_WITH_C, SCORPION_CASTS, barcrawlCostFrom, barcrawlDoneByCage, castRunes } from './barcrawl';

export type QuestJournalState = 'not started' | 'started' | 'complete' | 'unknown';

export type QuestResume = {
    // questlist:<key>, the quest list button that opens the journal.
    readonly key: string;
    // The journal title (interface 8144).
    readonly title: RegExp;
    // The varp stage that the journal text names, or undefined.
    readonly stage: (body: string) => number | undefined;
    // The varp stage at completion: a journal at this stage or higher has nothing to resume.
    readonly complete: number;
    // Items of the start preset that the quest takes before a stage: the sweep does not stage them for that stage.
    // `count` gives the items that the account holds at entry (pack and worn), for a stage that the journal does not split.
    // With the bank in view it also counts the banked quest items (bankedStage).
    readonly spent?: (stage: number, count?: (id: number) => number, varp?: ReadVarp) => readonly number[];
    // The script's FROM value for a varp stage (default: the stage itself). Undefined: the script cannot go on from the
    // start tile at that stage (the account stands in a cell, an arena or a cutscene), and the sweep refuses by name.
    readonly from?: (stage: number, here?: { x: number; z: number; level: number }) => number | undefined;
    // Quest items that the account got before a stage and that the script needs: the sweep withdraws them when the
    // pack and the worn slots do not hold them. An id that stands twice asks for two.
    readonly held?: (stage: number, count?: (id: number) => number) => readonly number[];
    // Items that the sweep stages beyond the preset pack at a stage: the price of a lost quest item that the script
    // gets again. `count` gives the items that the account holds at entry (pack and worn).
    readonly extra?: (stage: number, count?: (id: number) => number) => readonly { readonly id: number; readonly count: number }[];
    // The tile that the sweep stages a resume at in place of the preset start, from the items the account holds after
    // the bank pass (pack and worn). Undefined: the preset start.
    readonly start?: (stage: number, held: (id: number) => number, here?: { x: number; z: number; level: number }) => { readonly x: number; readonly z: number; readonly level: number } | undefined;
    // The script's FROM value when the script can go on where the account stands at entry, from the tile and the items
    // it holds (pack and worn). The sweep then hands over before its bank pass: that pass climbs down and walks to a
    // bank, and a quest area such as the Underground Pass has no way back in. Undefined: the bank pass and `from`.
    readonly inPlace?: (stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number, vitals?: QuestVitals) => number | undefined;
    // The quest's first talk, which the sweep takes before its buys and gathers when the prep leaves the start
    // (packages/workers/src/quest/sweep-plan.ts openerFirst). The script then goes on from `stage` at `start(stage)`.
    readonly opener?: QuestOpener;
};

export type QuestOpener = {
    readonly npc: RegExp;
    readonly tile: { readonly x: number; readonly z: number; readonly level: number };
    // The dialogue options, in order.
    readonly choices: readonly RegExp[];
    // The varp stage that the talk sets.
    readonly stage: number;
};

// The script's FROM value for a journal stage, or undefined for a stage with no resume from the start tile.
export function resumeFrom(resume: QuestResume, stage: number, here?: { x: number; z: number; level: number }): number | undefined {
    return resume.from ? resume.from(stage, here) : stage;
}

// Murder Mystery: %murderquest (varp 192) is 1 for the whole quest and 2 when complete (quest.constant). The proofs are
// other varps that the client cannot read (193 poison proof, 194 evidence bits), so a resume runs the script again
// from the guard: the window gives the thread again, the print match sets its bit again, and the salesman's question
// sets the poison proof back to 1 before the murderer's talk and loc (poison_salesman.rs2, quest_murder.rs2). The
// journal shows "indisputable evidence" once the poison proof is 3; the run is the same.
export function murderJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 2;
    if (/One of the guards has asked me for my help|I have indisputable evidence of who the murderer must be/i.test(text)) return 1;
    if (/I can start this quest by speaking to one of the Guards/i.test(text)) return 0;
    return undefined;
}
// A banked copy blocks a new one: the dagger's pickup checks the bank (quest_murder.rs2 opobj3,murderweapon), and each
// suspect's barrel checks ~obj_gettotal (murderbarrela-f). The run uses the dagger and the two suspects of the thread.
export const MURDER_HELD: readonly number[] = [1813, 1796, 1798, 1800, 1802, 1804, 1806];

// Scorpion Catcher: %scorpcatcher (varp 76), quests/quest_scorpcatcher/configs/quest_scorpcatcher.constant and
// quest.constant:51 (complete 6). The lines of scorpcatcher_journal.rs2 that only each stage shows, from the highest down.
export function scorpionJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 6;
    if (/The second Kharid Scorpion/i.test(text)) return 3;
    if (/been given the location of one/i.test(text)) return 2;
    if (/talk to the Seers about the lost Kharid Scorpions/i.test(text)) return 1;
    if (/I can start this quest by speaking to Thormac/i.test(text)) return 0;
    return undefined;
}
export const SCORPION_OUTPOST_WEST = { x: 2538, z: 3570, level: 0 } as const;
// The tile that quest-scorpion.ts walks to for the Seer (SEER 2702,3475, z - 2), and Thormac's empty cage (obj 456).
export const SCORPION_SEERS = { x: 2702, z: 3473, level: 0 } as const;
export const SCORPION_CAGE_EMPTY = 456;
const SCORPION_CAGE_FULL = 463;
/** Every Scorpion Catcher cage: empty 456, with any of the scorpions A, B and C 457-462, full 463. */
export const SCORPION_CAGES: readonly number[] = [456, 457, 458, 459, 460, 461, 462, 463];

export type ScorpionPlace = 'ladder' | 'cell' | 'gate' | 'room';
/**
 * The part of the Taverley dungeon that holds the tile, on the way of quest-scorpion.ts to scorpion A. 'ladder': the landing,
 * the jail and the east side of the dusty key gate (2924,9803). 'cell': Velrak's cell. 'gate': past the gate, up to the secret
 * wall. 'room': behind that wall. The corridor of the landing (x 2881-2888) is walled off from the hall behind the gate.
 */
export function scorpionPlace(p: { x: number; z: number }): ScorpionPlace | undefined {
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (!within(2868, 2960, 9680, 9840)) return undefined;
    if (within(2873, 2879, 9793, 9798)) return 'room';
    if (within(2928, 2934, 9683, 9689)) return 'cell';
    return within(2868, 2923, 9768, 9815) && !within(2881, 2888, 9792, 9815) ? 'gate' : 'ladder';
}

const SCORPION_CAVE_LEGS = [
    { label: 'to south cave', x: 2894, z: 9776, tol: 2, ticks: 30 },
    { label: 'to wall corridor', x: 2877, z: 9788, tol: 2, ticks: 34 },
    { label: 'to wall', x: 2875, z: 9799, tol: 1, ticks: 24 },
] as const;
/** The legs from the dusty key gate to the secret wall that are left from a tile past the gate. */
export function scorpionCaveLegs(p: { x: number; z: number }): readonly (typeof SCORPION_CAVE_LEGS)[number][] {
    return SCORPION_CAVE_LEGS.slice(p.x <= 2877 && p.z >= 9788 ? 2 : p.x <= 2890 && p.z < 9792 ? 1 : 0);
}

/**
 * Where quest-scorpion.ts goes on without a bank pass: in the dungeon and inside the outpost yard with scorpion B in the
 * cage (the ladder, the jail and the gates would come again), with the full cage beside the tower or with the runes of the
 * Camelot Teleport, and on Karamja, which has no bank, with the runes and the coins of the bars left. Elsewhere the bank is
 * near the way, and it brings the law rune that the last teleport can lack.
 */
export function scorpionInPlace(stage: number, here: { x: number; z: number }, held: (id: number) => number): number | undefined {
    if (stage < 2) return undefined;
    const within = (x0: number, x1: number, z0: number, z1: number) => here.x >= x0 && here.x <= x1 && here.z >= z0 && here.z <= z1;
    const holds = (casts: readonly string[]) => [...castRunes(casts)].every(([id, n]) => held(id) >= n);
    const [, varrock, camelot] = SCORPION_CASTS.plain;
    if (barcrawlDoneByCage(held) && (scorpionPlace(here) !== undefined || within(2546, 2552, 3560, 3580))) return 2;
    if (held(SCORPION_CAGE_FULL) > 0) return within(2640, 2790, 3380, 3510) || holds([camelot]) ? 2 : undefined;
    // Three laws: quest-barcrawl.ts barcrawlTeleportOrder. The least cost is that of the last Karamja bar signed.
    return onKaramja(here) && held(BARCRAWL_CARD) > 0 && held(563) >= 3 && holds([varrock, camelot])
        && held(995) >= barcrawlCostFrom(new Set(BARCRAWL_TELEPORT_BARS.slice(0, 5)), true) ? 2 : undefined;
}

// The Knight's Sword: %squire (varp 122), quests/quest_squire/configs/quest_squire.constant and quest.constant:55. The
// active lines of squire_journal.rs2, from the highest stage down.
export function squireJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 7;
    if (/to make a replica sword he will need two Iron Bars/i.test(text) || /Thurgo has now smithed me a replica of Sir Vyvin's sword/i.test(text)) return 6;
    if (/The Squire told me about a portrait of Sir Vyvin's father/i.test(text)) return 5;
    if (/Thurgo needs a picture of the sword before he can help/i.test(text)) return 4;
    if (/He will help me now I have gained his trust through pie/i.test(text)) return 3;
    if (/they dislike strangers, and LOVE redberry pies/i.test(text)) return 2;
    if (/The Squire suggests I speak to Reldo/i.test(text)) return 1;
    if (/I can start this quest by talking to the Squire/i.test(text)) return 0;
    return undefined;
}

// Observatory Quest: %itgronigen (varp 112, quest_itgronigen.constant: 1 started, 2 planks, 3 bronze bar, 4 molten
// glass, 5 lens mould, 6 lens; quest.constant complete 7). The lines of itgronigen_journal.rs2 that each stage adds,
// from the highest down: stages 1-4 list the items given so far, 5 asks for the lens, 6 sends the player to the
// observatory.
export function itgronigenJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 7;
    if (/has gone ahead to the Observatory\. He wants me to meet him/i.test(text)) return 6;
    if (/Fine by me!/i.test(text)) return 5;
    if (/1 lens mould/i.test(text)) return 4;
    if (/1 molten glass/i.test(text)) return 3;
    if (/1 bronze bar/i.test(text)) return 2;
    if (/3 wooden planks/i.test(text)) return 1;
    if (/I can start this quest by talking to the professor/i.test(text)) return 0;
    return undefined;
}
const ITGRONIGEN_PLANK = 960, ITGRONIGEN_BRONZE = 2349, ITGRONIGEN_GLASS = 1775;
const ITGRONIGEN_KEY = 601, ITGRONIGEN_MOULD = 602, ITGRONIGEN_LENS = 603;
// The professor takes the planks at 1, the bar at 2 and the glass at 3; at 4 he keeps the mould and gives the glass
// back, and at 5 he takes the lens (observatory_professor.rs2). A keep key or a mould from an earlier try saves the
// cavern trip at 4; the glass and the mould (or the lens) are the lens at 5.
export const itgronigenSpent = (stage: number): readonly number[] =>
    stage >= 4 && stage !== 5 ? [ITGRONIGEN_PLANK, ITGRONIGEN_BRONZE, ITGRONIGEN_GLASS]
        : stage >= 2 ? [ITGRONIGEN_PLANK, ...(stage >= 3 ? [ITGRONIGEN_BRONZE] : [])] : [];
export const itgronigenHeld = (stage: number): readonly number[] =>
    stage === 4 ? [ITGRONIGEN_KEY, ITGRONIGEN_MOULD] : stage === 5 ? [ITGRONIGEN_GLASS, ITGRONIGEN_MOULD, ITGRONIGEN_LENS] : [];

// Druidic Ritual: %druidquest (varp 80), quests/quest_druid/configs/quest_druid.constant and quest.constant:19
// (complete 4). Each branch of druid_journal.rs2, from the highest stage down: the struck lines of earlier stages come
// back at later stages, so each test names the line that only its own stage shows.
export function druidJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 4;
    if (/speak to Kaqemeex again and claim my reward/i.test(text)) return 3;
    if (/the Cauldron of Thunder in the dungeon South of Taverley/i.test(text)) return 2;
    if (/I should speak to Sanfew in the village to the South/i.test(text)) return 1;
    if (/I can start this quest by speaking to Kaqemeex/i.test(text)) return 0;
    return undefined;
}

// Demon Slayer: %demonstart (varp 222), quests/quest_demon/configs/demon.constant (Aris 1, Prysin 2, Traiborn's bones 3,
// one more per bone to 28, Silverlight 29) and quest.constant:15 (complete 30). demon_journal.rs2 shows one key-hunt
// text for 2-28 and lists only the keys in the inventory; the reader returns 2 plus a bit per key shown:
// DEMON_KEY.drain for the 1st key (silverlight_key_3, 2401, from the sewer), rovin for the 2nd (2400) and traiborn for
// the 3rd (2399). Every key comes again: Rovin gives his on each talk (captain_rovin.rs2:27-45), the drain drops a new
// one when none is held or banked (demon_slayer.rs2:27-41), and Traiborn asks for 25 more bones (traiborn.rs2:2-3, 77-80).
export const DEMON_KEY = { drain: 1, rovin: 2, traiborn: 4 } as const;
export const DEMON_KEY_ITEM = { drain: 2401, rovin: 2400, traiborn: 2399 } as const;
export function demonJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 30;
    if (/I reclaimed the magical sword Silverlight/i.test(text)) return 29;
    if (/Now I have all 3 keys/i.test(text)) return 2 + DEMON_KEY.drain + DEMON_KEY.rovin + DEMON_KEY.traiborn;
    if (/Sir Prysin needs 3 keys/i.test(text)) {
        return 2 + (/I have the 1st Key with me/i.test(text) ? DEMON_KEY.drain : 0) + (/I have the 2nd Key with me/i.test(text) ? DEMON_KEY.rovin : 0)
            + (/I have the 3rd Key with me/i.test(text) ? DEMON_KEY.traiborn : 0);
    }
    if (/I should ask Sir Prysin in Varrock Palace where it is/i.test(text)) return 1;
    if (/I can start this quest by speaking to the Gypsy/i.test(text)) return 0;
    return undefined;
}

// The 25 bones are for Traiborn's key only: spent once that key is held, and at Silverlight. A key in the bank does not
// show in the journal, so the bones stay in the kit then. The sweep takes every banked key and Silverlight.
export function demonSpent(stage: number): readonly number[] {
    return stage === 29 || (stage >= 2 && stage < 29 && ((stage - 2) & DEMON_KEY.traiborn) !== 0) ? [526] : [];
}
export function demonHeld(stage: number): readonly number[] {
    if (stage === 29) return [2402];
    return stage >= 2 ? [DEMON_KEY_ITEM.drain, DEMON_KEY_ITEM.rovin, DEMON_KEY_ITEM.traiborn] : [];
}

// Fight Arena: %arenaquest (varp 17), quests/quest_arena/configs/quest_arena.constant and quest.constant:3 (complete 14
// and 15). Each stage's own line of arena_journal.rs2, from the highest stage down: a stage's line comes back struck at
// later stages, and journalText drops the colour tags that tell them apart.
export function arenaJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 14;
    if (/General Khazard was a tough foe, but I eventually killed him/i.test(text)) return 13;
    if (/He challenged me to fight him, but I ran away/i.test(text)) return 12;
    if (/but he wants to kill me himself/i.test(text)) return 11;
    if (/General Khazard ordered me to fight his pet, Bouncer/i.test(text)) return 10;
    if (/I'm going to have to fight in the Arena!/i.test(text)) return 9;
    if (/I should talk to Jeremy in the Fight Arena!/i.test(text)) return 8;
    if (/I need to protect Jeremy and his father from a huge Ogre/i.test(text)) return 6;
    if (/Now I've got the keys I should try to rescue Lady Servil's family/i.test(text)) return 5;
    if (/One of the guards told me that he really likes Khali Brew/i.test(text)) return 3;
    if (/Luckily I found some Khazard armour in a chest/i.test(text)) return 2;
    if (/I should go to the Fight Arena and try to find her family/i.test(text)) return 1;
    if (/I can start this quest by speaking to Lady Servil/i.test(text)) return 0;
    return undefined;
}

// The places of the Khazard building (maps/m40_49.jm2). The floor of the arena. The cells and the hall south of them,
// where Khazard sends the player at 9 (general_khazard.rs2 general_khazard_belong_nobody). The rest inside: the hall, the
// guard's room, the corridor to the north door, and the ground outside the arena door, which has no way north.
export type ArenaPlace = 'floor' | 'cells' | 'inside';
export function arenaPlace(p?: { x: number; z: number; level: number } | null): ArenaPlace | undefined {
    if (!p || p.level !== 0) return undefined;
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    // The zone of the server holds 2606,3151 too, but the arena door at 2606,3152 shuts that tile out (fightarena_door2).
    if (p.x === 2606 && p.z === 3151) return 'inside';
    if (within(2581, 2606, 3151, 3171)) return 'floor';
    if (within(2586, 2604, 3139, 3144)) return 'cells';
    if (within(2585, 2606, 3139, 3144) || within(2607, 2620, 3139, 3167) || within(2614, 2620, 3168, 3171)) return 'inside';
    return undefined;
}

// quest-arena.ts goes on from the start tile beside Lady Servil. At 1-5 the chest gives the Khazard armour again and the
// drunk guard spare keys (quest_arena.rs2:5-28, khazard_guard.rs2:78-83). At 6 and 8 the disguise opens the north door,
// and the arena door lets the player in; at 9-11 the guard at the north door puts him in the arena
// (quest_arena.rs2:33-57, 88-99). At 12-13 Lady Servil queues the completion (lady_servil.rs2:8-13).
// On the floor nothing lets the player out before Bouncer is dead, so a bank pass cannot start there.
export function arenaFrom(stage: number, here?: { x: number; z: number; level: number }): number | undefined {
    if (stage >= 12) return 12;
    return stage >= 6 && arenaPlace(here) === 'floor' ? undefined : stage;
}

// In place at each stage where the account stands on the ground of its next step. The barman's Khali brew costs 5 coins
// until the pack holds the brew or the keys. The ogre fight on the floor has its own rule (canResumeArenaOgre).
const ARENA_KEYS = 76, ARENA_BREW = 77, ARENA_COINS = 995;
export function arenaInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const place = arenaPlace(here);
    if (stage >= 6 && stage <= 11) return (place === 'floor' && stage >= 8) || (place === 'cells' && stage === 9) ? stage : undefined;
    const ground = place !== undefined || (here.level === 0 && here.x >= 2555 && here.x <= 2625 && here.z >= 3128 && here.z <= 3205);
    if (stage < 1 || !ground) return undefined;
    if (stage < 5 && held(ARENA_COINS) < 5 && !held(ARENA_BREW) && !held(ARENA_KEYS)) return undefined;
    return stage >= 12 ? 12 : stage;
}

/** The floor and the cells have no way out before Bouncer is dead: the account can only fight on, with the points and the
 *  Hitpoints that it has. */
export const arenaLocked = (p?: { x: number; z: number; level: number } | null): boolean => ['floor', 'cells'].includes(arenaPlace(p) ?? '');

/** arenaLocked for the tile of a session. */
export function arenaLockedNow(s?: { sdk: { getState(): { player?: { worldX: number; worldZ: number; level: number } | null } | null } }): boolean {
    const p = s?.sdk.getState()?.player;
    return !!p && arenaLocked({ x: p.worldX, z: p.worldZ, level: p.level });
}

// The arena floor has its own resume of the ogre fight. The key and both pieces of the disguise prove the entry kit.
export function arenaFloor(p?: { worldX: number; worldZ: number; level: number } | null): boolean {
    return !!p && arenaPlace({ x: p.worldX, z: p.worldZ, level: p.level }) === 'floor';
}

export function canResumeArenaOgre(stage: number, onFloor: boolean, held: readonly { id: number }[]): boolean {
    return stage === 6 && onFloor && [74, 75, 76].every(id => held.some(i => i.id === id));
}

// Family Crest: %crestquest (varp 148), quests/quest_crest/configs/quest_crest.constant:1-11 and quest.constant:13
// (complete 11). The journal reads no other varp; the fish lines at 2 and the jewellery lines at 7 read the pack
// (crest_journal.rs2:37-41, 73-74). Each stage's own active line of crest_journal.rs2, from the highest stage down.
// The longest journal (stage 10) has about 20 lines, under the 49 that split_init shows.
export function crestJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 11;
    if (/Johnathon lost his piece of the family crest to a demon/i.test(text)) return 10;
    if (/I found Johnathon looking very ill at the Jolly Boar Inn/i.test(text)) return 9;
    if (/The final crest piece is with their brother Johnathon/i.test(text)) return 8;
    if (/Avan will give me his crest piece if I can bring him a ruby/i.test(text)) return 7;
    if (/I should find a dwarf named Boot who lives somewhere in/i.test(text)) return 6;
    if (/The Al-Kharid Gem Trader told me that Avan is wearing a/i.test(text)) return 5;
    if (/Caleb told me his brother Avan is on a treasure hunt/i.test(text)) return 4;
    if (/I have one crest piece, I need to find the other two/i.test(text)) return 3;
    if (/Caleb will let me have his piece in return for/i.test(text)) return 2;
    if (/I need to find his son Caleb\. The last Dimintheis heard of/i.test(text)) return 1;
    if (/I can start this quest by speaking to Dimintheis/i.test(text)) return 0;
    return undefined;
}

// Caleb takes the 5 cooked fish at 2 -> 3 (crest_caleb.rs2:64-79). quest-crest.ts makes the ring and necklace from the
// 2 'perfect' gold bars and 2 rubies after the gem trader (5) and before Avan's first talk (6). Avan takes the jewellery at
// 7 -> 8. Until then the pack tells whether the account has it (`count`): a death takes it, and without both pieces the
// bars and rubies are staged. With no pack to read, they count as spent from 6. Johnathon takes one
// of the 2 antipoisons (crest_johnathon.rs2:21) and the script drinks the other, so neither is in `spent`.
const CREST_FISH = [373, 365, 361, 329, 315]; // swordfish, bass, tuna, salmon, shrimp
const CREST_BAR = 2365, CREST_RUBY = 1603;
// The server names Caleb's piece avan_crest (779) and Avan's piece caleb_crest (780) (crest_caleb.rs2:79, crest_man.rs2:59).
const CREST_PIECE_CALEB = 779, CREST_PIECE_AVAN = 780, CREST_PIECE_JOHNATHON = 781, FAMILY_CREST = 782;
const CREST_RING = 773, CREST_NECKLACE = 774;
export const CREST_JEWELLERY: readonly number[] = [CREST_RING, CREST_NECKLACE];

export function crestJewelleryMade(count: (id: number) => number): boolean {
    return CREST_JEWELLERY.every((id) => count(id) > 0);
}

export function crestSpent(stage: number, count?: (id: number) => number): readonly number[] {
    const made = stage >= 8 || (count ? stage >= 5 && crestJewelleryMade(count) : stage >= 6);
    return [...(stage >= 3 ? CREST_FISH : []), ...(made ? [CREST_BAR, CREST_RUBY] : [])];
}

/** The needs of a bank pass of the resumed quest: `owned` counts the pack and the bank, because banked jewellery also took the bars and the rubies. Bench: extra:sweep-crest-banked-jewellery. */
export function crestNeeds(base: ReadonlyMap<number, number>, stage: number | undefined, owned: (id: number) => number): Map<number, number> {
    const spent = stage === undefined ? [] : crestSpent(stage, owned);
    return new Map([...base].filter(([id]) => !spent.includes(id)));
}

/** The needs `base`, which hold the extra items `was` of the login (QuestResume.extra), with `now` in their place: the bank shows what is not lost. */
export function withExtra(base: ReadonlyMap<number, number>, was: readonly { readonly id: number; readonly count: number }[], now: readonly { readonly id: number; readonly count: number }[]): Map<number, number> {
    const next = new Map(base);
    for (const [rows, sign] of [[was, -1], [now, 1]] as const) for (const i of rows) next.set(i.id, (next.get(i.id) ?? 0) + sign * i.count);
    return new Map([...next].filter(([, count]) => count > 0));
}

/** The needs `base` without the items that the stage spent. An item that `extra` names too stays with that count: the last rope of The Dig Site. */
export function withoutSpent(base: ReadonlyMap<number, number>, spent: readonly number[], extra: readonly { readonly id: number; readonly count: number }[] = []): Map<number, number> {
    const next = new Map(base);
    for (const id of spent) next.delete(id);
    for (const i of extra) if (spent.includes(i.id)) next.set(i.id, i.count);
    return next;
}

// The quest items of a stage that quest-crest.ts needs: Caleb's piece from 3 (crest_caleb.rs2:79); the 'perfect' ring
// and necklace from 5 until Avan takes them at 7 -> 8 (crest_man.rs2:53-59); Avan's piece from 8; at 10 Johnathon's
// piece (Chronozon's drop, crest_chronozon.rs2:4-5) or the joined crest (quest_crest.rs2:117-123).
export function crestHeld(stage: number): readonly number[] {
    if (stage >= 10) return [CREST_PIECE_CALEB, CREST_PIECE_AVAN, CREST_PIECE_JOHNATHON, FAMILY_CREST];
    if (stage >= 8) return [CREST_PIECE_CALEB, CREST_PIECE_AVAN];
    if (stage >= 5) return [CREST_PIECE_CALEB, CREST_RING, CREST_NECKLACE];
    if (stage >= 3) return [CREST_PIECE_CALEB];
    return [];
}

/**
 * The runes, beyond the 6 laws of the preset, for a piece that a death took: Camelot Teleport to Caleb and Lumbridge
 * Teleport to Avan (quest-crest.ts lostPieces).
 */
export function crestExtra(stage: number, count: (id: number) => number = () => 1): readonly { readonly id: number; readonly count: number }[] {
    const caleb = stage >= 4 && count(CREST_PIECE_CALEB) === 0, avan = stage >= 8 && count(CREST_PIECE_AVAN) === 0;
    if ((!caleb && !avan) || count(FAMILY_CREST) > 0) return [];
    return [{ id: 556, count: (caleb ? 5 : 0) + (avan ? 3 : 0) }, ...(avan ? [{ id: 557, count: 1 }] : [])];
}

// Throne of Miscellania: %misc_quest (varp 359; quest_misc.constant: King 10, Sigrid 20, King 30, Sigrid 40, Brand's
// anthem 50, Ghrim's anthem 60, Sigrid's treaty 70, the treaty given 80, the King signed 90; complete 100). Two counters
// in %misc_varbit_1 (varp 361) are hidden: Princess Astrid's affection (misc_journal.rs2 marriage_sub_quest shows only
// "agreed to marry me", %misc_affection 40) and the approval (shown only at 90, while below 96 of 127). The stage is
// %misc_quest, plus 1 when Astrid has agreed, plus 2 at 90 when the approval is 96 or more. quest-misc.ts courts Astrid
// before the weeding and the peace, so a journal past 10 has her agreement. A stop inside her three sets goes on at the
// first step that %misc_varbit_1 and %misc_varbit_3 do not count (miscCourted). A second weeding is safe: at full approval the gardener says
// "Don't trouble yourself further" and the herbs add nothing (weed_herbs.rs2).
export const MISC_AGREED = 1;
export const MISC_SUPPORTED = 2;
export function miscJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 100;
    const quest = /I gave the King the giant pen, and he signed the treaty/i.test(text) ? 90
        : /I gave the King the treaty\./i.test(text) ? 80
        : /Queen Sigrid gave me the treaty for the King to sign/i.test(text) ? 70
        : /Advisor Ghrim made a better version/i.test(text) ? 60
        : /Prince Brand composed an anthem/i.test(text) ? 50
        : /national anthem\. I talked to Queen Sigrid/i.test(text) ? 40
        : /sovereign nation\. I talked to King Vargas/i.test(text) ? 30
        : /I talked to Queen Sigrid\./i.test(text) ? 20
        : /I offered to become the new ruler of Miscellania/i.test(text) ? 10
        : /I can start this quest by talking to King Vargas/i.test(text) ? 0
        : undefined;
    if (quest === undefined || quest === 0) return quest;
    return quest + (/agreed to marry me/i.test(text) ? MISC_AGREED : 0)
        + (quest === 90 && !/I need to get the support of the population/i.test(text) ? MISC_SUPPORTED : 0);
}
/** A varp of the client, or undefined when the server did not send it. */
export type ReadVarp = (id: number) => number | undefined;
// The bits of %misc_varbit_3 (varp 363, quest_misc.varbit) for each set: her three answers, the gift and the emote.
const MISC_COURT = {
    flowers: { base: 1, bit: 25 }, dance: { base: 1, bit: 27 }, bow: { base: 2, bit: 26 }, kiss: { base: 3, bit: 28 },
    answers1: { base: 1, bit: 16 }, answers2: { base: 2, bit: 19 }, answers3: { base: 3, bit: 22 },
    // The talk that opens a set: %misc_affection alone counts these.
    set1: { base: 0 }, set2: { base: 1 }, set3: { base: 2 },
} as const;
/** Whether Astrid counted a step of her courting; `n` is the answer of a set (0 to 2). %misc_affection: varp 361 bits 25-31. */
export function miscCourted(step: keyof typeof MISC_COURT, varp: ReadVarp, n = 0): boolean {
    const s: { base: number; bit?: number } = MISC_COURT[step];
    const base = Math.floor((((varp(361) ?? 0) >>> 25) & 0x7f) / 10);
    return base > s.base || (base === s.base && s.bit !== undefined && (((varp(363) ?? 0) >>> (s.bit + n)) & 1) === 1);
}
// Astrid's flowers, bow and ring after she agrees, and before that each gift that she took; the iron bar and the logs after the pen signed the treaty.
// At 80 the journal does not show Derrik's work, so the item tells it: the nib took the bar (derrik.rs2), and the pen the nib and the logs (misc_quest.rs2). Held:
// the item that each peace stage hands on (prince_brand.rs2, advisor_ghrim.rs2, queen_sigrid.rs2, derrik.rs2).
export function miscSpent(stage: number, held?: (id: number) => number, varp?: ReadVarp): readonly number[] {
    if ((stage % 10 & MISC_AGREED) === 0) return varp ? [...(miscCourted('flowers', varp) ? [2472] : []), ...(miscCourted('bow', varp) ? [841] : [])] : [];
    const has = (id: number) => stage >= 80 && (held?.(id) ?? 0) > 0;
    const pen = stage >= 90 || has(3898);
    return [2472, 841, 1635, ...(pen || has(3897) ? [2351] : []), ...(pen ? [1511] : [])];
}
/** The needs of a bank pass of the resumed quest: `owned` counts the pack and the bank, because a banked nib or pen also took its items. */
export function miscNeeds(base: ReadonlyMap<number, number>, stage: number | undefined, owned: (id: number) => number): Map<number, number> {
    const spent = stage === undefined ? [] : miscSpent(stage, owned);
    return new Map([...base].filter(([id]) => !spent.includes(id)));
}
export function miscHeld(stage: number): readonly number[] {
    const quest = stage - (stage % 10);
    return quest === 50 ? [3894] : quest === 60 ? [3895] : quest === 70 ? [3896] : quest === 80 ? [3897, 3898] : [];
}
/** The peace talks that a journal stage still needs. A death can take the item that a talk gave: Prince Brand composes the
 * anthem again at 50 and 60 when the pack holds neither one (prince_brand.rs2), Advisor Ghrim corrects a second copy at 60
 * (advisor_ghrim.rs2 lostanthem), and Queen Sigrid writes the treaty again at 70 (queen_sigrid.rs2). */
export function miscPeaceTalks(stage: number, held: (id: number) => number): { brand: boolean; ghrim: boolean; treaty: boolean } {
    const quest = stage - (stage % 10), lost = (id: number) => held(id) === 0;
    const ghrim = quest < 60 || (quest === 60 && lost(3895));
    return { brand: quest < 50 || (ghrim && lost(3894)), ghrim, treaty: quest < 70 || (quest === 70 && lost(3896)) };
}

// Witch's House: %ballquest (varp 226), quests/quest_ball/configs/quest_ball.constant:1-6 and quest.constant:5. The
// active lines of ball_journal.rs2, from the highest stage down. Stages 3 and 5 (the diary read after the mouse) show
// one text: the parser names 3, and quest-ball.ts runs both alike. Stages 1 and 2 (the magnet found) also show one
// text: the parser names 1, the sweep withdraws a banked magnet, and quest-ball.ts skips the cupboard with one in the pack.
export function ballJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 7;
    if (/Now the shapeshifter is dead I should return the boy's ball/i.test(text)) return 6;
    if (/I should avoid the witch to reach the shed with the ball/i.test(text)) return 3;
    if (/I should find a way into the garden where the ball is/i.test(text)) return 1;
    if (/I can start this quest by speaking to the little boy/i.test(text)) return 0;
    return undefined;
}

const BALL_CHEESE = 1985, BALL_MAGNET = 2410, BALL_SHED_KEY = 2411, BALL_BALL = 2407;

// The places behind the witch's front door (maps/m45_54.jm2, m45_154.jm2). The hedges and the railing close the garden,
// and the front door opens from outside with its key only, so the route service has no way out of them.
export type BallPlace = 'basement' | 'house' | 'garden' | 'shed';
export function ballPlace(p?: { x: number; z: number; level: number } | null): BallPlace | undefined {
    if (!p || p.level !== 0) return undefined;
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (within(2897, 2909, 9869, 9878)) return 'basement';
    if (within(2934, 2937, 3459, 3467)) return 'shed';
    if (within(2901, 2907, 3468, 3476) || within(2901, 2903, 3466, 3467)) return 'house';
    if (within(2901, 2933, 3460, 3466) || within(2909, 2912, 3467, 3475)) return 'garden';
    return undefined;
}

// In place behind the front door at each stage: quest-ball.ts goes on from the room where the account stands. The boy
// takes the ball from the pack (boy.rs2:27-33), so beside the garden the ball needs no bank pass.
export function ballInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (stage >= 1 && ballPlace(here)) return stage;
    const beside = here.level === 0 && here.x >= 2890 && here.x <= 2945 && here.z >= 3448 && here.z <= 3480;
    return stage === 6 && beside && held(BALL_BALL) > 0 ? stage : undefined;
}

// Holy Grail: %grail (varp 5), quests/quest_grail/configs/quest_grail.constant (2, 3, 4, 7, 8, 9) and quest.constant:27
// (complete 10). Each stage's own line of grail_journal.rs2, from the highest stage down. No server script sets 5 or 6;
// there the journal holds only the two struck start lines, and the parser names no stage. The longest journal has 22
// lines, under the 49 that split_init shows.
export function grailJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 10;
    if (/I honoured the Fisher King's request to find his son/i.test(text)) return 9;
    if (/The Fisher King is very sick\. He has asked me to find his son/i.test(text)) return 8;
    if (/I need to find a weapon that can defeat him somehow/i.test(text)) return 7;
    if (/According to a Crone on Entrana I need to go to where the/i.test(text)) return 4;
    if (/Merlin suggested two things to help find the Grail/i.test(text)) return 3;
    if (/King Arthur has sent me questing for the Holy Grail of legend/i.test(text)) return 2;
    if (/I can start this quest by speaking to King Arthur at Camelot Castle/i.test(text)) return 0;
    return undefined;
}

// quest-grail.ts HG_FROM is a milestone. 2: Merlin on (milestone 1). 3: Entrana on (2). 4 and 7 (the titan beaten
// without Excalibur worn, black_knight_titan.rs2:30-32): Galahad on (3); the script skips Galahad with a napkin held and
// the manor with two whistles held. 8: Sir Percival on (7). 9: the restored realm on (8), skipped with the grail held.
export function grailFrom(stage: number): number | undefined {
    switch (stage) {
        case 0: return 0;
        case 2: return 1;
        case 3: return 2;
        case 4: case 7: return 3;
        case 8: return 7;
        case 9: return 8;
        default: return undefined;
    }
}

const GRAIL_NAPKIN = 15, GRAIL_WHISTLE = 16, HOLY_GRAIL = 19, EXCALIBUR = 35, GRAIL_LAW = 563;
// The scimitars that quest-grail.ts wields against the titan (GRAIL_MELEE_WEAPONS), the preset's own first.
const GRAIL_SCIMITARS = [1333, 1331, 1329] as const;

// The napkin opens the whistle door (quest_grail.rs2:31), the whistles cross to the realm and back
// (quest_grail.rs2:37-50) and one goes to Sir Percival (sir_percival.rs2:43-47); King Arthur takes the grail from the
// pack only, and a banked grail stops a second pick-up (quest_grail.rs2:69-72). Before the titan the script fights with
// Excalibur and a scimitar: the banked ones are withdrawn.
export function grailHeld(stage: number): readonly number[] {
    if (stage >= 2 && stage <= 3) return [EXCALIBUR, ...GRAIL_SCIMITARS];
    if (stage === 4 || stage === 7) return [GRAIL_NAPKIN, GRAIL_WHISTLE, EXCALIBUR, ...GRAIL_SCIMITARS];
    if (stage === 8) return [GRAIL_NAPKIN, GRAIL_WHISTLE];
    if (stage === 9) return [GRAIL_NAPKIN, GRAIL_WHISTLE, HOLY_GRAIL];
    return [];
}

// The script leaves Excalibur and the scimitar on the Port Sarim dock before Entrana (a drop lasts 300 ticks,
// drop.rs2:22), so a run that ended there has lost both. The sweep does not ask for them: Excalibur alone beats the
// titan, and the Lady of the Lake gives it again for 500 coins to a player who holds none (lady_of_the_lake.rs2:4-35).
// From 8 the titan is behind the account and no block wields a weapon.
export function grailSpent(stage: number): readonly number[] {
    return stage >= 2 ? [EXCALIBUR, GRAIL_SCIMITARS[0]] : [];
}

export function grailExtra(stage: number, count: (id: number) => number = () => 0): readonly { id: number; count: number }[] {
    return stage >= 2 && stage <= 7 && count(EXCALIBUR) === 0 ? [{ id: 995, count: 500 }] : [];
}

export type GrailPlace = 'entrana' | 'dock' | 'manor' | 'brimhaven' | 'realm' | 'restored';
/**
 * The part of the route of quest-grail.ts that holds the tile: Entrana, the Port Sarim dock, Draynor Manor, Brimhaven,
 * the realm of the Fisher King (map square 43,73) and the restored realm that %grail 9 opens (41,73).
 */
export function grailPlace(p: { x: number; z: number }): GrailPlace | undefined {
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (within(2752, 2815, 4672, 4735)) return 'realm';
    if (within(2624, 2687, 4672, 4735)) return 'restored';
    if (within(2800, 2880, 3325, 3395)) return 'entrana';
    if (within(3026, 3056, 3215, 3250)) return 'dock';
    if (within(3097, 3119, 3354, 3373)) return 'manor';
    if (within(2735, 2800, 3140, 3245)) return 'brimhaven';
    return undefined;
}

/**
 * The law runes that the rest of quest-grail.ts takes, one for each teleport: Falador, Falador again after the
 * Goblin Diplomacy talk (passing-stops.ts bartenderStop), Camelot (Galahad), Falador (the manor), Camelot (the realm),
 * Falador (Sir Percival), Camelot (the restored realm), Camelot (King Arthur).
 */
export function grailLaws(stage: number, here: { x: number; z: number }, held: (id: number) => number): number {
    const place = grailPlace(here);
    const east = place === 'entrana' || (here.x >= 2900 && here.z < 4000);
    if (stage <= 2) return 8;
    if (stage === 3) return east ? 6 : 8;
    if (stage >= 9) return held(HOLY_GRAIL) > 0 || !east ? 1 : 2;
    if (stage >= 8) return east ? 2 : 3;
    if (held(GRAIL_WHISTLE) >= 2) return east ? 4 : 3;
    if (held(GRAIL_NAPKIN) > 0) return east ? 4 : 5;
    return east ? 6 : 5;
}

/**
 * quest-grail.ts goes on where the account stands when the pack holds the law runes of the rest of the route. Before
 * the titan it also needs Excalibur; on Entrana and on the dock the sword lies where the script dropped it. A bank pass
 * from Entrana costs the 300 ticks of the dropped sword. The realm has no road out: only a whistle leaves it, so there the
 * script goes on without the law runes and walks or sails where it cannot cast.
 */
export function grailInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const from = grailFrom(stage), place = grailPlace(here);
    if (from === undefined || stage < 2) return undefined;
    if (place === 'realm' || place === 'restored' ? held(GRAIL_WHISTLE) === 0 : held(GRAIL_LAW) < grailLaws(stage, here, held)) return undefined;
    if (stage < 8 && held(EXCALIBUR) === 0 && place !== 'entrana' && place !== 'dock') return undefined;
    // King Arthur and Merlin stand in Camelot: a resume before Merlin goes on there only.
    if (stage === 2 && Math.max(Math.abs(here.x - 2764), Math.abs(here.z - 3508)) > 40) return undefined;
    return from;
}

// Goblin Diplomacy: %goblinquest (varp 62; quest_gobdip.constant: bartender 1, orange asked 2, orange given 3, blue
// given 4, brown given 5; quest.constant complete 6). Each stage's last journal line is its own; a later page keeps the
// earlier lines struck through, so the reader checks the highest stage first. Wartface takes one armour a stage
// (quest_gobdip.rs2 inv_del), and at 5 his greeting queues the reward (goblin_diplomacy_greet_player_reply case 5).
export function gobdipJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 6;
    if (/I should see if they liked the Brown Goblin Armour/i.test(text)) return 5;
    if (/original Brown Goblin Armour to try out instead/i.test(text)) return 4;
    if (/Blue Goblin Armour to try out instead/i.test(text)) return 3;
    if (/I should bring the goblins some Orange Goblin Armour/i.test(text)) return 2;
    if (/I should investigate before it turns into a full blown war/i.test(text)) return 1;
    if (/I can start this quest by talking to the Bartender/i.test(text)) return 0;
    return undefined;
}
// After the bartender the quest goes on at the generals' hut, 30 tiles from the goblins that drop the mail.
const GOBDIP_GENERALS = { x: 2957, z: 3508, level: 0 } as const;
const GOBDIP_MAIL = 288;
const GOBDIP_ORANGE_DYE = 1769;
const GOBDIP_BLUE_DYE = 1767;
// The kit is 3 plain mails and both dyes. Each given colour drops its dye and one mail; spent removes every mail, extra
// asks again for the mails still owed.
export function gobdipSpent(stage: number): readonly number[] {
    return stage >= 4 ? [GOBDIP_MAIL, GOBDIP_ORANGE_DYE, GOBDIP_BLUE_DYE] : stage === 3 ? [GOBDIP_MAIL, GOBDIP_ORANGE_DYE] : [];
}
export function gobdipExtra(stage: number): readonly { id: number; count: number }[] {
    return stage === 4 ? [{ id: GOBDIP_MAIL, count: 1 }] : stage === 3 ? [{ id: GOBDIP_MAIL, count: 2 }] : [];
}
// A mail dyed before the stop (orange 286, blue 287) is taken from the bank.
export function gobdipHeld(stage: number): readonly number[] {
    return stage === 2 ? [286, 287] : stage === 3 ? [287] : [];
}

// Merlin's Crystal: %arthur (varp 14), quests/quest_arthur/configs/quest_arthur.constant:1-7 and quest.constant:4
// (complete 7). The journal (arthur_journal.rs2, questlist:arthur) also reads bit 0 of %excalibur_components_progress
// (varp 15) and the pack at stage 4 (arthur_journal.rs2:45-63); the stage comes from the one line that only that
// stage shows, from the highest stage down.
export function merlinJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 7;
    if (/Now that Merlin is freed I should speak to King Arthur/i.test(text)) return 6;
    if (/I should free Merlin by using Excalibur on the crystal/i.test(text)) return 5;
    if (/To bind Thrantax to my will I will need the following/i.test(text)) return 4;
    if (/There might be a way to enter with a delivery by sea/i.test(text)) return 3;
    if (/Gawain think this was the work of Morgan Le Faye/i.test(text)) return 2;
    if (/I should ask the other Knights if they have any advice/i.test(text)) return 1;
    if (/I can start this quest by speaking to King Arthur/i.test(text)) return 0;
    return undefined;
}

// quest-merlin.ts MC_FROM is a milestone: %arthur 1-4 the same, 5 (Thrantax bound) 8, 6 (Merlin free, King Arthur
// only) 9. %arthur 4 covers milestones 4-7: the script skips the candle maker for a held candle, the Lady for a held
// Excalibur and the chaos altar when the journal names its words.
const MERLIN_FROM: readonly number[] = [0, 1, 2, 3, 4, 8, 9];
const MERLIN_WAX = 30, MERLIN_LIT_CANDLE = 32, MERLIN_EXCALIBUR = 35, MERLIN_UNLIT_CANDLE = 38, MERLIN_BREAD = 2309;

// Temple of Ikov: %ikov (varp 26), quests/quest_ikov/configs/quest_ikov.constant:1-8 and quest.constant:35-36
// (complete 80 on the Armadyl side, 90 on the Lucien side). Each stage's own text of ikov_journal.rs2, from the highest
// stage down. Stages 20 and 30 show one text (ikov_journal.rs2:29-36), so the parser names 20. The journal is at most
// 13 lines.
export function ikovJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return /the staff had made him more powerful/i.test(text) ? 90 : 80;
    if (/I will kill Lucien\. The guardians gave me a pendant/i.test(text)) return 70;
    if (/Winelda teleported me across after I got her twenty limpwurt roots/i.test(text)) return 60;
    if (/Winelda will teleport me across if I first get her twenty limpwurt roots/i.test(text)) return 50;
    if (/I went into another chamber and was attacked by a Fire Warrior/i.test(text)) return 40;
    if (/I have found some boots of lightness/i.test(text)) return 20;
    if (/Lucien has asked me to retrieve the Staff of Armadyl/i.test(text)) return 10;
    if (/I can start this quest at the Flying Horse Inn/i.test(text)) return 0;
    return undefined;
}

// The index in quest-ikov.ts STAGES (['start', 'low', 'arrows', 'warrior', 'winelda', 'teleport', 'lucien'],
// q.stageName). 'warrior' (a debug preset at %ikov 30 by the trap-lever door) has no journal text of its own.
export function ikovFrom(stage: number): number | undefined {
    switch (stage) {
        case 0: return 0;               // start
        case 10: return 1;              // low: the cellar ladder, the boots, the lever
        case 20: case 30: return 2;     // arrows: the chests if fewer than 10 arrows, the trap lever, its door
        case 40: return 4;              // winelda: through the door of fear and the two doors, "Yes I do!"
        case 50: case 60: return 5;     // teleport: the roots (50) or a free teleport (60), the guardian
        case 70: return 6;              // lucien: Varrock Teleport, the pendant of Armadyl, the kill
    }
    return undefined;
}

const IKOV_LIT_CANDLE = 33, IKOV_KNIFE = 946, IKOV_LIMPWURT = 225, IKOV_ICE_ARROW = 78, PENDANT_LUCIEN = 86, PENDANT_ARMADYL = 87;

// Quest items that the script needs from a stage on: the pendant of Lucien for the door of fear north
// (ikov_dungeon.rs2:15-23) at 10-60, the ice arrows for the Fire Warrior at 20-30, the pendant of Armadyl to attack
// Lucien at 70 (quest_ikov.rs2:26).
// Without the pendant of Armadyl the way to the guardian takes the pendant of Lucien again.
export function ikovHeld(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 70) return count && count(PENDANT_ARMADYL) === 0 ? [PENDANT_ARMADYL, PENDANT_LUCIEN] : [PENDANT_ARMADYL];
    if (stage === 20 || stage === 30) return [PENDANT_LUCIEN, IKOV_ICE_ARROW];
    if (stage >= 10) return [PENDANT_LUCIEN];
    return [];
}

// The script drops the knife and the lit candle after the boots (stage 10), and Winelda takes the 20 roots at 50 -> 60
// (winelda.rs2:9).
export function ikovSpent(stage: number): readonly number[] {
    if (stage >= 60) return [IKOV_LIT_CANDLE, IKOV_KNIFE, IKOV_LIMPWURT];
    if (stage >= 20) return [IKOV_LIT_CANDLE, IKOV_KNIFE];
    return [];
}

/** The temple under Hemenster and its dark lower rooms, down to the closet of the boots (maps/m41_152.jm2, m41_153.jm2). */
export const inIkovTemple = (p: { x: number; z: number; level: number }): boolean =>
    p.level === 0 && p.x >= 2630 && p.x <= 2670 && p.z >= 9760 && p.z <= 9814;

/**
 * At stage 10 the script goes on inside the temple with its whole kit. The closet of the boots is shut by a web that grows
 * back 100 ticks after a cut (general_use/scripts/web.rs2), so the walker has no way from it to a bank.
 */
export const ikovInPlace = (stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined =>
    stage === 10 && inIkovTemple(here) && held(PENDANT_LUCIEN) > 0 && held(IKOV_KNIFE) > 0 && held(IKOV_LIT_CANDLE) > 0 && held(IKOV_LIMPWURT) >= 20 ? 1 : undefined;

// Dragon Slayer: %dragonquest (varp 176; quests/quest_dragon/configs/quest_dragon.constant, complete 10 at
// quest.constant:18). The journal also shows the side varps %dragon_oracle, %dragon_shield and %dragon_goblin (184, 186,
// 187), the map pieces in the pack (inv only: dragon_journal.rs2:103, 110, 121) and the shield (:151-153). The stage is
// %dragonquest * 10, plus at %dragonquest 2 the part that the text shows:
//   20  a side varp unset: "return to Oziach" (dragon_journal.rs2:26-27; %dragonquest 3 shows the same text, :38-39)
//   21  all side varps set; no Oracle rhyme and no map piece 3 in the pack
//   22  the Oracle's rhyme: %dragon_oracle 2 and no piece 3 in the pack (:113-114, 135-146)
//   23  map piece 3 or the joined map in the pack (:110-111)
// The longest journal has 27 lines, under the 49 that split_init shows.
export function dragonJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 100;
    if (/Now all I need to do is kill the dragon!/i.test(text)) return 90;
    if (/Now I should go to my ship in Port Sarim and set sail for Crandor!/i.test(text)) return 80;
    // %dragonquestvar reaches 3 only with %dragonquest 3 -> 7 (lady_lumbridge.rs2:79-87).
    if (/I still need to find a captain for my ship/i.test(text)) return /I have repaired my ship using wooden planks/i.test(text) ? 70 : 30;
    if (/I should see if there is a ship for sale in Port Sarim/i.test(text)) {
        if (/I found the piece of the map that was hidden in beneath Ice Mountain/i.test(text)) return 23;
        if (/Last, a bowl that's not seen heat/i.test(text)) return 22;
        return 21;
    }
    if (/I should return to Oziach for more detailed instructions/i.test(text)) return 20;
    if (/I should speak to Oziach, who lives by the cliffs to the west of Edgeville/i.test(text)) return 10;
    if (/I can start this quest by speaking to the Guildmaster/i.test(text)) return 0;
    return undefined;
}

// quest-dragon.ts DS_FROM (a milestone) for each stage: 20 goes back to Oziach, 21 asks the Oracle, 22 goes to the magic
// door, 23 starts at the maze; at 21-23 the script skips the mine, the maze and the Duke when it holds their piece or
// the shield. 30 repairs the ship, 70 goes to Wormbrain, 80 sails, 90 kills Elvarg (off Crandor it sails again first:
// dragonslayer_ned.rs2:22-24 reset the ship).
export function dragonFrom(stage: number): number | undefined {
    switch (stage) {
        case 0: return 0;
        case 10: case 20: return 1;
        case 21: return 2;
        case 22: return 3;
        case 23: return 4;
        case 30: return 11;
        case 70: return 12;
        case 80: return 14;
        case 90: return 15;
        default: return undefined;
    }
}

const MELZAR_KEY = 1542, DS_PART1 = 1535, DS_PART2 = 1536, DS_PART3 = 1537, DS_MAP = 1538, ANTIDRAGON_SHIELD = 1540;
const DS_DOOR_ITEMS = [1907, 1791, 301, 950]; // wizard's mind bomb, unfired bowl, lobster pot, silk
const DS_PLANK = 960, DS_NAILS = 1539, DS_HAMMER = 2347, DS_SHIP_COINS = 2_000;

// Quest items (quest_dragon.obj tradeable=no) that the account got before a stage and still needs. Oziach does not give
// a second Melzar's key while one is in the bank (oziach.rs2:122). Pieces 1 and 3 and the shield come before the ship,
// piece 2 and the map at 70 (Wormbrain, then the join, crandor_map.rs2:34-45); the map goes to Ned at 80. At 21-23 an
// account can hold each piece, the shield or the joined map in any order: Wormbrain can come before the ship. No chest
// gives its piece while the piece or the map is banked (melzars_maze.rs2:160, magic_door.rs2:50), and the journal counts
// the pack only, so a banked one comes back to the pack. Practice case: extra:sweep-dragon-chest-room-map.
export function dragonHeld(stage: number): readonly number[] {
    if (stage === 20) return [MELZAR_KEY];
    if (stage >= 21 && stage <= 23) return [MELZAR_KEY, DS_PART3, DS_PART1, ANTIDRAGON_SHIELD, DS_MAP, DS_PART2];
    if (stage === 30) return [DS_PART1, DS_PART3, DS_MAP, DS_PART2, MELZAR_KEY, ANTIDRAGON_SHIELD];
    if (stage === 70) return [DS_PART1, DS_PART2, DS_PART3, DS_MAP, MELZAR_KEY, ANTIDRAGON_SHIELD];
    if (stage === 80 || stage === 90) return [ANTIDRAGON_SHIELD];
    return [];
}

/** The key of Melzar's Maze is gone and piece 1 is still in there. Oziach gives another one (oziach.rs2:122). */
export const dragonNeedsKey = (from: number, held: (id: number) => boolean): boolean =>
    from >= 2 && from < 14 && !held(MELZAR_KEY) && !held(DS_PART1) && !held(DS_MAP);
/** The pieces and the shield that the quest still takes at milestone `from` and that the pack does not hold. */
export function dragonLost(from: number, held: (id: number) => boolean): number[] {
    if (from < 5 || from > 14) return [];
    const pieces = from >= 14 || held(DS_MAP) ? [] : [DS_PART1, DS_PART3];
    return [...pieces, ANTIDRAGON_SHIELD].filter(id => !held(id));
}

// The magic door takes its four items (magic_door.rs2:10-16) and opens freely after (:24-26). Each plank takes 4 nails
// (lady_lumbridge.rs2:77-78); at 90 the crash reset the hull and the second sail needs them again. Klarense takes 2,000
// coins (klarense.rs2:91-96) and Wormbrain 10,000 (wormbrain.rs2:63-71).
// Each of the two is asked for only by an account without its goods: piece 3 or the map for the door, piece 2 or the map
// for Wormbrain.
export function dragonSpent(stage: number, count: (id: number) => number = () => 0): readonly number[] {
    const map = count(DS_MAP) > 0, wormbrain = map || count(DS_PART2) > 0 ? [995] : [];
    if (stage >= 21 && stage <= 23) return [...(stage === 23 || map || count(DS_PART3) > 0 ? DS_DOOR_ITEMS : []), ...wormbrain];
    if (stage === 30) return [...DS_DOOR_ITEMS, ...wormbrain];
    if (stage === 70) return [...DS_DOOR_ITEMS, DS_PLANK, DS_NAILS, ...wormbrain];
    if (stage === 80) return [...DS_DOOR_ITEMS, DS_PLANK, DS_NAILS, 995];
    if (stage === 90) return [...DS_DOOR_ITEMS, 995];
    return [];
}
/** The coins for Klarense, when Wormbrain has his: the ship is bought after stage 23. */
export const dragonExtra = (stage: number, count: (id: number) => number = () => 0): readonly { readonly id: number; readonly count: number }[] =>
    stage >= 21 && stage <= 23 && (count(DS_MAP) > 0 || count(DS_PART2) > 0) ? [{ id: 995, count: DS_SHIP_COINS }] : [];

export const DRAGON_DUKE_STAIRS = { x: 3206, z: 3210, level: 0 } as const;
export const DRAGON_NED_DOOR = { x: 3102, z: 3258, level: 0 } as const;
export function dragonStart(
    stage: number,
    held: (id: number) => number,
): typeof DRAGON_DUKE_STAIRS | typeof DRAGON_NED_DOOR | undefined {
    return stage === 90 ? (held(ANTIDRAGON_SHIELD) > 0 ? DRAGON_NED_DOOR : DRAGON_DUKE_STAIRS) : undefined;
}

export function dragonInPlace(
    stage: number,
    here: { x: number; z: number; level: number },
    held: (id: number) => number,
): number | undefined {
    // Melzar's Maze has no way back to a bank. The pack holds what the ship, Wormbrain and the map still take.
    if (stage === 23 && mazeRoom(here)) {
        return held(DS_PLANK) >= 3 && held(DS_NAILS) >= 12 && held(DS_HAMMER) > 0 && held(995) >= 12_000 && held(DS_PART3) > 0 ? 4 : undefined;
    }
    if (stage !== 90 || held(ANTIDRAGON_SHIELD) <= 0 || here.level !== 0) return undefined;
    const onCrandorSurface = here.x >= 2816 && here.x < 2880 && here.z >= 3215 && here.z <= 3315;
    const inCrandorDungeon = here.x >= 2816 && here.x < 2880 && here.z >= 9536 && here.z < 9664;
    return onCrandorSurface || inCrandorDungeon ? 15 : undefined;
}

const SQUIRE_PIE = 2325, SQUIRE_BAR = 2351, SQUIRE_SWORD = 667, SQUIRE_BLURITE = 668, SQUIRE_PORTRAIT = 666;
// A step between two tries can bank them. Sir Vyvin's cupboard gives no portrait while the bank holds one (cupboards.rs2:27).
export const squireHeld = (stage: number): readonly number[] =>
    [...(stage >= 1 ? [SQUIRE_BLURITE] : []), ...(stage === 5 ? [SQUIRE_PORTRAIT] : []), ...(stage === 6 ? [SQUIRE_SWORD] : [])];
// What quest-squire.ts bakes the pie from: the uncooked pie, or the shell, the dish or a burnt pie with the coins for the
// redberries (3) and the flour (10) of Wydin's shop.
const SQUIRE_RAW_PIE = 2321, SQUIRE_SHELLS = [2315, 2313, 2329], SQUIRE_SHOP_COINS = 20;
// The ways of the quest: Varrock, Falador and Port Sarim with the peninsula of Thurgo, but not Karamja, the ice dungeon
// under his cliff (maps/m46_149.jm2, m47_149.jm2), and the two floors of the castle on the way to Sir Vyvin's cupboard.
function squireGround(p: { x: number; z: number; level: number }): boolean {
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (p.level > 0) return p.level <= 2 && within(2978, 2999, 3330, 3348);
    return within(2930, 3235, 3185, 3510) || within(2980, 3060, 3120, 3184) || within(2985, 3075, 9540, 9600);
}
// In place when the pack holds all that the rest of the quest takes: the pie up to stage 2, and for the sword (6) two iron
// bars and the blurite ore or a pickaxe to mine it (quest_squire.rs2). With the sword in the pack nothing is left to take.
export function squireInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (stage < 1 || !squireGround(here)) return undefined;
    if (stage === 6 && held(SQUIRE_SWORD) > 0) return stage;
    if (held(SQUIRE_BAR) < 2 || !(held(SQUIRE_BLURITE) > 0 || MINING_PICKAXES_DESC.some(id => held(id) > 0))) return undefined;
    const pie = held(SQUIRE_PIE) > 0 || held(SQUIRE_RAW_PIE) > 0
        || (SQUIRE_SHELLS.some(id => held(id) > 0) && held(995) >= SQUIRE_SHOP_COINS);
    return stage >= 3 || pie ? stage : undefined;
}
// The Knight's Sword after the squire talk (1) goes to Reldo in the Varrock palace (quest-squire.ts 'to reldo' walks
// through 3211,3470). The sweep stages there: the pie's prep ends in Varrock (the range at 3221,3497).
export const SQUIRE_RELDO_ROAD = { x: 3211, z: 3470, level: 0 } as const;
export function squireStart(stage: number): typeof SQUIRE_RELDO_ROAD | undefined {
    return stage === 1 ? SQUIRE_RELDO_ROAD : undefined;
}
// The squire in the Falador castle courtyard (quest-squire.ts SQUIRE, 'squire 1'): "Ok, I'll give it a go." sets 1
// (quest_squire.rs2:1-60).
export const SQUIRE_OPENER: QuestOpener = {
    npc: /^squire$/i,
    tile: { x: 2978, z: 3342, level: 0 },
    choices: [/how is life as a squire/i, /i can make a new sword/i, /would these dwarves make another/i, /i'll give it a go/i],
    stage: 1,
};
// Raw beef, rat, bear and chicken (quest_druid preset), and the enchanted meats of the Cauldron of Thunder.
const DRUID_RAW_MEATS = [2132, 2134, 2136, 2138];
const DRUID_ENCHANTED_MEATS = [522, 523, 524, 525];

// Ernest the Chicken: %haunted (varp 32), quests/quest_haunted/configs/quest_haunted.constant (Veronica 1, Oddenstein's
// story 2) and complete 3 (veronica.rs2:17). The parts come at any stage (quest_haunted.rs2). At 2 haunted_journal.rs2
// marks each part in the inventory struck through (@str@) and each missing one red (@dre@); the reader returns 2 plus
// a HAUNTED_PART bit per part held. complete is 100 so those bits fit below it. The engine's line split puts @bla@
// after a @str@ that follows a coloured line (FontType.split), so colour tags may stand between @str@ and the words.
export const HAUNTED_PART = { oil: 4, gauge: 8, tube: 16 } as const;
export const HAUNTED_COMPLETE = 100;
const hauntedHeldPart = (body: string, part: string) => new RegExp(`@str@(?:@[a-z]{3}@)*1 ${part}`, 'i').test(body);
export function hauntedJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return HAUNTED_COMPLETE;
    if (/I've spoken to Dr Oddenstein/i.test(text)) {
        return 2 + (hauntedHeldPart(body, 'Oil Can') ? HAUNTED_PART.oil : 0) + (hauntedHeldPart(body, 'Pressure Gauge') ? HAUNTED_PART.gauge : 0)
            + (hauntedHeldPart(body, 'Rubber Tube') ? HAUNTED_PART.tube : 0);
    }
    if (/I need to find Ernest/i.test(text)) return 1;
    if (/I can start this quest by speaking to Veronica/i.test(text)) return 0;
    return undefined;
}

// The fish food and the poison are for the pressure gauge, the spade for the closet key and so the rubber tube: spent
// once the part shows in the journal. A banked part does not show; the sweep takes it.
export function hauntedSpent(stage: number): readonly number[] {
    return [...((stage & HAUNTED_PART.gauge) !== 0 ? [272, 273, 274] : []), ...((stage & HAUNTED_PART.tube) !== 0 ? [952] : [])];
}
export function hauntedHeld(stage: number): readonly number[] {
    return stage >= 1 ? [277, 271, 276, 275, 274] : [];
}

// A run in the manor goes on there: the front door opens from the south only, the secret room by its lever, and the
// cellar by its levers. The script has the gauge before it goes in, the tube before the cellar and the oil before the
// stairs up. The poison, the fish food and the spade are outside.
export function hauntedInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const place = ernestPlace(here), oil = held(277) > 0, gauge = held(271) > 0, tube = held(276) > 0;
    if (!place || stage < 1 || stage >= HAUNTED_COMPLETE || !gauge) return undefined;
    if (place === 'manor') return tube || held(275) > 0 ? stage : undefined;
    return tube && (place !== 'upstairs' || oil) ? stage : undefined;
}

// Death Plateau: two independent tracks in death_journal.rs2:
//   %death_equiproom (0, 10, 20, 30, 40, 50, 55, 60, 70, 80=complete)
//   ~death_get_map   (0..8)
// Encoded as equip * 10 + map (0 = not started, 100..708 = started, 800 = complete).
export function deathJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 800;
    if (/I can start this quest by speaking to Denulth/i.test(text)) return 0;
    let equip: number | undefined;
    if (/I have found the combination to the equipment room and unlocked the door|I put the stone balls in the right places/i.test(text)) equip = 70;
    else if (/It turned out the IOU was written on the back of the combination/i.test(text)) equip = 60;
    else if (/gambled with the guard until he ran out of money/i.test(text)) equip = 55;
    else if (/I bought the guard a drink and he seemed more helpful/i.test(text)) equip = 50;
    else if (/Eohric says to buy the guard a drink/i.test(text)) equip = 40;
    else if (/The guard wouldn't talk to me!/i.test(text)) equip = 30;
    else if (/Eohric said that the equipment room guard is staying at the local inn/i.test(text)) equip = 20;
    else if (/I have offered to help Denulth|I have found another way up Death Plateau for Denulth/i.test(text)) equip = 10;
    if (equip === undefined) return undefined;
    let map = 0;
    if (/I checked the secret way and it is safe|I have found another way up Death Plateau for Denulth/i.test(text)) map = 8;
    else if (/I need to check that the secret way is safe/i.test(text)) map = 7;
    else if (/I gave Tenzing the ten loaves of bread, ten cooked trout and the Spiked boots/i.test(text)) map = 6;
    else if (/I have given Dunstan the certificate to prove that his son has been signed up/i.test(text)) map = 5;
    else if (/Denulth gave me a certificate to prove that Dunstan's son/i.test(text)) map = 4;
    else if (/Dunstan will help me if I get his son signed up/i.test(text)) map = 3;
    else if (/Tenzing will show me a secret way up Death Plateau/i.test(text)) map = 2;
    else if (/Saba says that there is a sherpa living nearby/i.test(text)) map = 1;
    return equip * 10 + map;
}

const DEATH_VALID_EQUIP = new Set([0, 10, 20, 30, 40, 50, 55, 60, 70]);
export function deathFrom(stage: number): number | undefined {
    const equip = Math.floor(stage / 10);
    const map = stage % 10;
    if (!DEATH_VALID_EQUIP.has(equip) || map < 0 || map > 8) return undefined;
    if (equip === 0 && map > 0) return undefined;
    return stage;
}

const DEATH_ALE = 1905, DEATH_BLURBERRY = 2064, DEATH_PREMADE_BLURBERRY = 2028, DEATH_COINS = 995, DEATH_IRON = 2351, DEATH_BREAD = 2309, DEATH_TROUT = 333;
const DEATH_IOU = 3103, DEATH_COMBO = 3102, DEATH_MAP = 3104, DEATH_BOOTS = 3105, DEATH_SPIKED = 3107, DEATH_CERT = 3114;

export function deathSpent(stage: number): readonly number[] {
    const equip = Math.floor(stage / 10);
    const map = stage % 10;
    const out: number[] = [];
    if (equip >= 50) out.push(DEATH_ALE);
    if (equip >= 55) out.push(DEATH_BLURBERRY, DEATH_PREMADE_BLURBERRY, DEATH_COINS);
    if (map >= 6) out.push(DEATH_IRON, DEATH_BREAD, DEATH_TROUT);
    return out;
}

export function deathHeld(stage: number): readonly number[] {
    const equip = Math.floor(stage / 10);
    const map = stage % 10;
    const out: number[] = [];
    if (equip === 55) out.push(DEATH_IOU);
    else if (equip >= 60) out.push(DEATH_COMBO);
    if (map >= 2 && map <= 5) out.push(DEATH_BOOTS, DEATH_SPIKED, DEATH_CERT);
    if (map >= 7) out.push(DEATH_MAP);
    return out;
}

// A phrase that starts in the current-stage colour (@dbl@ or @dre@), with any colour tag or space between its words. A
// journal that prints every reached stage strikes the earlier ones through (@str@), so only the current stage's own
// paragraph starts this way.
function currentLine(phrase: string): RegExp {
    const words = phrase.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`@(?:dbl|dre)@${words.join('(?:\\s|@[a-z0-9]+@)+')}`, 'i');
}

// Prince Ali Rescue: %princequest (varp 273), quests/quest_prince/configs/quest_prince.constant (Hassan 10, Osman 20,
// Leela's prep 30, Joe drunk 40, Keli tied 50, the prince out 100) and complete 110. At 20 prince_journal.rs2 says
// "with me" for each disguise part in the inventory; the reader returns 20 plus a PRINCE_HELD bit for the key, the
// paste and the wig. %prince_keystatus (made by Osman, claimed from Leela) is not in the journal.
export const PRINCE_HELD = { key: 1, paste: 2, wig: 4 } as const;
export function princeJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 110;
    if (/I should return to Hassan to claim my reward/i.test(text)) return 100;
    if (/I can now free Prince Ali/i.test(text)) return 50;
    if (/The last thing I need to do is deal with Lady Keli/i.test(text)) return 40;
    if (/Before I can free Prince Ali, I need to deal with the Guard/i.test(text)) return 30;
    if (/Talk to Leela near Draynor Village for advice/i.test(text)) {
        return 20 + (/I have a duplicate of the key with me/i.test(text) ? PRINCE_HELD.key : 0)
            + (/I have some skin paste with me/i.test(text) ? PRINCE_HELD.paste : 0) + (/I have a wig suitable for a disguise with me/i.test(text) ? PRINCE_HELD.wig : 0);
    }
    if (/I should go and speak to Osman for details/i.test(text)) return 10;
    if (/I can start this quest by speaking to Hassan/i.test(text)) return 0;
    return undefined;
}

// The kit's parts by what they make: the soft clay and the bronze bar the key (Keli's print, Osman), the 3 wool and the
// yellow dye the wig (Ned), the ashes, redberries, flour and water the paste (Aggie); then the beers for Joe (40) and
// the rope for Keli. She is back 100 ticks after the rope and the cell door stays shut while she is near, so a resume
// from 50 brings a rope too. The prince takes the key and the disguise (100).
const PRINCE_KEY_KIT = [1761, 2349], PRINCE_WIG_KIT = [1759, 1765], PRINCE_PASTE_KIT = [592, 1951, 1933, 1929];
// Until the prince is out, a wig or a paste that a death took is made again, and Leela sells another key (leela.rs2:15-29).
export function princeSpent(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 20 && stage < 30) {
        return [...((stage - 20) & PRINCE_HELD.key ? PRINCE_KEY_KIT : []), ...((stage - 20) & PRINCE_HELD.paste ? PRINCE_PASTE_KIT : []),
            ...((stage - 20) & PRINCE_HELD.wig ? PRINCE_WIG_KIT : [])];
    }
    if (stage < 30) return [];
    const lost = (id: number) => stage < 100 && count !== undefined && count(id) === 0;
    return [...PRINCE_KEY_KIT, ...(lost(2419) ? [] : PRINCE_WIG_KIT), ...(lost(2424) ? [] : PRINCE_PASTE_KIT), ...(stage >= 40 ? [1917] : []), ...(stage >= 100 ? [954, 1013] : [])];
}
// The print, the plain wig, the key, the blond wig and the paste: a banked one is taken.
export function princeHeld(stage: number): readonly number[] {
    if (stage >= 20 && stage < 30) return [2423, 2421, 2418, 2419, 2424];
    return stage >= 30 && stage < 100 ? [2418, 2419, 2424] : [];
}

// Regicide: %regicide_quest (varp 328, quests/quest_regicide/configs/quest_regicide.constant; complete 15). Stage 1 is set
// by the King's messenger before talking to King Lathas (regicide_kings_messenger.rs2:24-26), so the quest enters with a
// started journal. regicide_journal.rs2 prints a paragraph for every reached stage, struck through below the current
// one, and split_init keeps 49 lines (player/scripts/quest_journal.rs2:3): a late journal can lose its last lines. So
// only the current stage's own paragraph names a stage, and a journal without it names none (the sweep refuses).
export function regicideJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 15;
    const at = (phrase: string) => currentLine(phrase).test(body);
    if (at('When returning home I met an elf')) return 14;
    if (at('Lord Iorwerth has given me a message')) return 13;
    if (at('The catapult provided a great way')) return 12;
    if (at('Lord Iorwerth has given me a book') || at('The bomb was quite hard to make') || at('The chemist read the book')) return 11;
    if (at('I have found the camp of King Tyras')) return 10;
    if (at('Pushing my way through the undergrowth')) return 9;
    if (at('I asked the tracker about the tracks')) return 8;
    if (at('I have found some tracks leading off')) return 7;
    if (at('After proving that I was not a bandit')) return 6;
    if (at('Lord Iorwerth has given me his pendant') || at("The tracker didn't trust me")) return 5;
    if (at('Lord Iorwerth has offered the help')) return 4;
    if (at('I have met a elvish scout party')) return 3;
    if (at('King Lathas has asked me to re-enter')) return 2;
    if (at('A courier has given me a message')) return 1;
    if (/King Lathas will send word/i.test(text) || /I can start this quest by speaking to King Lathas/i.test(text)) return 0;
    return undefined;
}

// quest-regicide.ts STAGES: the debug stages, then j2-j14, one start for each journal stage. Every jN start begins at the
// preset tile in King Lathas's room. j2-j10 and j12 cross the Underground Pass first (pass(1)), j11 teleports to Falador
// (or crosses the pass first for parts that a death took, regicide-place.ts regicideGathers),
// j13 walks down to the Arianwyn zone, j14 talks to King Lathas.
export const REGICIDE_STAGES = ['start', 'tir1', 't8', 'falador', 'up2', 'tir2', 'home',
    'j2', 'j3', 'j4', 'j5', 'j6', 'j7', 'j8', 'j9', 'j10', 'j11', 'j12', 'j13', 'j14'] as const;
export function regicideFrom(stage: number): number | undefined {
    if (stage <= 1) return 0;
    const at = REGICIDE_STAGES.indexOf(`j${stage}` as (typeof REGICIDE_STAGES)[number]);
    return at < 0 ? undefined : at;
}
const RG = { summons: 3206, pendant: 3208, sulphur: 3209, quicklime: 3213, limeDust: 3214, sulphurDust: 3215, barrel: 3216, lid: 3218, fused: 3219, tar: 3220, naphtha: 3221, mixS: 3222, mixQ: 3223, cloth: 3224, rawRabbit: 3226, rabbit: 3228, message: 3207 };
// The parts of the bomb that are made: the lime dust (furnace, pestle and pot, quest_regicide.rs2:649-712), the naphtha
// (the still) and the cloth (the loom, :672-691). A later product shows the parts in it, and the catapult (12) took the
// bomb. The journal shows 11 from Iorwerth's book to the catapult, so there the held items tell. No count: nothing is made.
export function regicideMade(stage: number, count?: (id: number) => number): { lime: boolean; naphtha: boolean; cloth: boolean } {
    const made = (...ids: number[]) => stage >= 12 || ids.some((id) => (count?.(id) ?? 0) > 0);
    return { lime: made(RG.limeDust, RG.mixQ, RG.lid, RG.fused), naphtha: made(RG.naphtha, RG.mixQ, RG.lid, RG.fused), cloth: made(RG.cloth, RG.fused) };
}
// The lime dust took the pestle, the pot and the limestone, and the cloth took the wool; the second pass and the
// Underground Pass kit (arrows, bow, tinderbox, spade, rope) are done at 13.
// No script asks for the King's summons after stage 1. Bench: extra:sweep-regicide-no-summons.
export function regicideSpent(stage: number, count?: (id: number) => number): readonly number[] {
    const made = regicideMade(stage, count);
    const burnt = made.lime || (count?.(RG.quicklime) ?? 0) > 0;
    return [...(stage >= 1 ? [RG.summons] : []), ...(made.lime ? [233, 1931] : []), ...(burnt ? [3211] : []), ...(made.cloth ? [1759] : []),
        ...(stage >= 13 ? [884, 841, 590, 952, 954] : [])];
}
export function regicideHeld(stage: number): readonly number[] {
    if (stage === 5) return [RG.barrel, RG.cloth, RG.pendant];
    if (stage >= 4 && stage <= 7) return [RG.barrel, RG.cloth];
    if (stage >= 8 && stage <= 10) return [RG.barrel, RG.tar, RG.cloth, RG.sulphur, RG.sulphurDust];
    if (stage === 11) return [RG.fused, RG.lid, RG.mixQ, RG.mixS, RG.naphtha, RG.limeDust, RG.quicklime, RG.tar, RG.sulphurDust, RG.cloth, RG.rawRabbit, RG.rabbit];
    if (stage === 13) return [RG.message];
    return [];
}

// Shades of Mort'ton: %morttonquest (varp 339), quests/quest_mortton/configs/quest_mortton.constant (diary 5, serum 10,
// Razmire's task 15, a shade each 20-40, Razmire 45, Ulsquire 47, the temple talk 50, the repair 55, the altar 60, the
// sacred oil 65, the pyre logs 70, the logs on the pyre 75, the pyre lit 80) and quest.constant:67 (complete 85).
// mortton_journal.rs2 adds a line for each stage reached and ends on the current stage's own line, so the reader
// tests the highest stage first.
export function morttonJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 85;
    const stages: Array<[number, RegExp]> = [
        [80, /The shades spirit was released, I should tell Ulsquire/i],
        [75, /I need to put the shade remains on the funeral pyre/i],
        [70, /pyre logs are connected to the Shade remains|I have some Shade remains, I need to find a way|I have some pyre logs, perhaps/i],
        [65, /putting the Shades to rest by giving them a holy cremation/i],
        [60, /There must be some way to make use of the altar/i],
        [55, /I've started rebuilding the temple/i],
        [50, /wishes he could rebuild it/i],
        [47, /maybe if I investigate around here a little more/i],
        [45, /I should show the shade remains to Ulsquire/i],
        [40, /I've killed all five shades/i],
        [35, /I've killed four shades/i],
        [30, /I've killed three shades/i],
        [25, /I've killed two shades/i],
        [20, /I've killed one shade/i],
        [15, /I have to kill five shades/i],
        [10, /I made the serum/i],
        [5, /I discovered a diary|I've found a diary/i],
        [0, /I can start this quest by exploring the town of Mort'ton/i],
    ];
    return stages.find(([, re]) => re.test(text))?.[0];
}

// The tarromin, the vial and the ashes make the serum (10); the hammer, the planks, the limestone bricks and the paste
// repair the temple (to 60; sweep-plan.ts BUILD_PACK); the olive oil becomes the sacred oil (65); the tinderbox lights
// the altar (60) and the pyre (80). The logs stay to 80: the pyre holds its logs for 49 ticks only
// (mortton_pyre.rs2 add_logs_to_funeral_pyre), so a resume at 75 makes pyre logs again when it holds none.
// Until the pyre is lit, a lost sacred oil is made again at the altar, and a cold altar takes the hammer first.
// The pyre logs take two doses (mortton_pyre.rs2), so one dose (3436) is no oil.
// The town has the herb and the vial of one more serum, but no ashes: they stay a need while the doses are too few.
const MORTTON_OIL = [3432, 3430, 3434, 3438];
export const morttonOilLost = (stage: number, count: (id: number) => number): boolean =>
    stage >= 60 && stage < 80 && !MORTTON_OIL.some((id) => count(id) > 0);
/** The doses in the four vials of Serum 207. */
export const morttonDoses = (held: (id: number) => number): number => held(3414) + 2 * held(3412) + 3 * held(3410) + 4 * held(3408);
/** The doses that the quest still takes from a stage: one for the store until the temple stands or for new olive oil (`oilLost`), one for Ulsquire's last talk. */
export const morttonDosesNeeded = (stage: number, oilLost = false): number => (stage < 60 || (stage < 80 && oilLost) ? 2 : 1);
export function morttonSpent(stage: number, count?: (id: number) => number): readonly number[] {
    const oilLost = !!count && morttonOilLost(stage, count), hammer = oilLost ? [] : [2347];
    const brews = !!count && stage < 85 && morttonDoses(count) < morttonDosesNeeded(stage, oilLost);
    return [...(stage >= 10 ? [253, 227, ...(brews ? [] : [592])] : []), ...(stage >= 60 ? [...hammer, 960, 3420, 1941] : []), ...(stage >= 65 ? [3424] : []),
        ...(stage >= 80 ? [1511, 590] : [])];
}
// A serum 207 opens each talk with the afflicted Razmire and Ulsquire (razmire_keelgan.rs2:30-48,
// ulsquire_shauncy.rs2:4-53) from 10 to the last talk at 80. The diary, the shade remains, the olive oil, the sacred
// oil and the pyre logs: a banked one is taken.
/** From stage 45 the script goes on in Mort'ton when the pack holds what the rest takes, so no bank trip to Canifis. */
export function morttonInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const inTown = here.level === 0 && here.x >= 3465 && here.x <= 3525 && here.z >= 3262 && here.z <= 3330;
    if (!inTown || stage < 45 || stage >= 80) return undefined;
    const any = (ids: readonly number[]) => ids.some(id => held(id) > 0);
    const pyre = stage < 70 ? any([1511]) : any([3438]);
    const oil = stage < 65 ? any([3424, 3422, 3426, 3428]) || held(995) >= 500 : stage >= 70 || any([3432, 3430, 3434]);
    const temple = stage >= 65 || held(2347) > 0;
    const remains = stage < 47 ? 3 : 1;
    return any([590]) && any([3414, 3412, 3410, 3408]) && held(3396) >= remains && pyre && oil && temple ? stage : undefined;
}

export function morttonHeld(stage: number): readonly number[] {
    return [...(stage >= 50 && stage < 60 ? [960, 3420, 1941, 3424, 3422, 3426, 3428] : []), ...(stage === 5 ? [3395] : []), ...(stage >= 10 && stage < 85 ? [3414, 3412, 3410, 3408] : []),
        ...(stage >= 10 && stage < 80 ? [3396] : []), ...(stage >= 60 && stage < 65 ? [3424, 3422, 3426, 3428] : []),
        ...(stage >= 65 && stage < 80 ? [3432, 3430, 3434, 3436] : []), ...(stage >= 70 && stage < 80 ? [3438] : [])];
}

// Troll Stronghold: %troll_quest (varp 317), quests/quest_troll/configs/quest_troll.constant (started 10, Dad 20, prison
// 30, Godric 40) and quest.constant (complete 50); troll_journal.rs2. Stage 41 is 40 with Mad Eadgar freed too
// ("I've rescued Godric and Mad Eadgar."): Eadgar's Ruse needs him freed (quest_eadgar.rs2:129-131).
export function trollJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 50;
    if (/I've rescued Godric and Mad Eadgar/i.test(text)) return 41;
    if (/I've rescued Godric/i.test(text)) return 40;
    if (/I have found my way into the prison/i.test(text)) return 30;
    if (/I have defeated the Troll Champion/i.test(text)) return 20;
    if (/I promised Denulth that I would rescue Godric/i.test(text)) return 10;
    if (/I can start this quest by speaking to Denulth/i.test(text)) return 0;
    return undefined;
}

// quest-troll.ts STAGES: the debug stages, then the starts beside Denulth for each journal stage.
export const TROLL_STAGES = ['start', 'arena', 'inside', 'back', 'j10', 'j20', 'j30', 'j40', 'j41'] as const;
export function trollFrom(stage: number): number | undefined {
    const at = TROLL_STAGES.indexOf(`j${stage}` as (typeof TROLL_STAGES)[number]);
    return at < 0 ? undefined : at;
}
/** A general and the prison guards took 34, 43 and 32 prayer points on seeds 7, 8 and 9 of extra:sweep-troll-general-again. */
const TROLL_GENERAL_PRAYER = 45;
/**
 * From the rocks above Death Plateau to the arena the script goes on where the account stands. The way back to a bank takes
 * the same rocks, and the client finds no path from the pass down to the troll rocks (2864,3621 to 2856,3613).
 */
export function trollInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number, vitals?: QuestVitals): number | undefined {
    // The top floor of the stronghold, before the prison door has taken the key of a Troll General (stage 30). A general hits
    // up to 38, so an account with too few prayer points goes to a bank and an altar first (sweep-travel.ts
    // leaveTrollStronghold). Under half its hitpoints with no shark it goes too, but only by Falador Teleport: on foot the walk
    // past the throwers needs food, and under prayer the general takes 0 to 10 hitpoints. Benches extra:sweep-troll-general-again,
    // extra:sweep-troll-general-tele, extra:sweep-troll-general-foot, extra:sweep-troll-general-hurt, extra:sweep-troll-general-weak.
    const top = here.level === 2 && here.x >= 2815 && here.x <= 2875 && here.z >= 10040 && here.z <= 10120;
    const fit = !!vitals && vitals.prayer >= TROLL_GENERAL_PRAYER && (held(385) > 0 || vitals.hp * 2 >= vitals.maxHp || !castsFaladorExit(vitals.magic, held));
    if (top && stage === 20 && (held(3135) > 0 || fit)) return TROLL_STAGES.indexOf('inside');
    const pass = here.level === 0 && here.x >= 2850 && here.x <= 2925 && here.z >= 3596 && here.z <= 3628;
    return pass && stage >= 10 && stage <= 40 && held(3105) > 0 ? trollFrom(stage) : undefined;
}
// The prison key until the prison door takes it (quest_troll.rs2:221-230); the cell keys until their cells take them
// (:283-305). Twig and Berry give a key only when the pack holds none (troll_stronghold_camp_guard.rs2:69-75).
export function trollHeld(stage: number): readonly number[] {
    if (stage === 20) return [3135];
    if (stage === 30) return [3136, 3137];
    if (stage === 40) return [3137];
    return [];
}

// Eadgar's Ruse: %eadgar_quest (varp 335), quests/quest_eadgar/configs/quest_eadgar.constant and quest.constant (complete
// 110); eadgar_journal.rs2 prints the reached stages struck through and the current one. Stage 71 is 70 with items other
// than the dirty clothes still owed; stage 101 is 100 with the goutweed in the pack. Stage 15 is
// 10 with Eadgar asked before Burntmeat (a hand-played start): Burntmeat then sets 25. 20 and 25 share one journal line and read as 20.
export function eadgarJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 110;
    if (/I snuck into the storeroom and got some goutweed\. I should bring this to Sanfew/i.test(text)) return 101;
    if (/I should sneak in and get some goutweed/i.test(text)) return 100;
    if (/I should get the key to the storeroom and unlock it/i.test(text)) return 90;
    if (/I should give the fake man to the Troll cook/i.test(text)) return 87;
    if (/I fetched the parrot back from the Troll prison rack\. I should go tell Eadgar/i.test(text)) return 86;
    if (/I need to fetch the parrot back from the prison rack/i.test(text)) return 85;
    if (/I made the Troll potion\. I should go give it to Mad Eadgar|I need to make a troll truth potion/i.test(text)) return 80;
    if (/I still need to bring him:/i.test(text)) {
        const owed = text.slice(text.search(/I still need to bring him:/i));
        return /Logs|raw chicken|sheaves of grains|sheaf of grain/i.test(owed) ? 71 : 70;
    }
    if (/I should go and find out the rest of Mad Eadgar's plan/i.test(text)) return 60;
    if (/I need to hide the parrot somewhere/i.test(text)) return 50;
    if (/I need to bring Eadgar a parrot from the Zoo/i.test(text)) return 30;
    if (/I need to get a tasty human for the Troll Cook/i.test(text)) return 20;
    if (/I should ask the Troll Cook/i.test(text)) return 15;
    if (/I need to find out where to get Goutweed - Mad Eadgar may be able to help/i.test(text)) return 10;
    if (/I can start this quest by speaking to Sanfew/i.test(text)) return 0;
    return undefined;
}

// Nature Spirit: %druidspirit (varp 307), quests/quest_druidspirit/configs/quest_druidspirit.constant (complete 110);
// druidspirit_journal.rs2 prints the reached steps struck through and the current one. 5 and 10 share one line and read
// as 10, 50 and 55 share one and read as 50. Each later stage also prints the struck lines of the stages before it, so
// the reader tests the newest stage first.
export function druidspiritJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 110;
    if (/I should tell Filliman that I've killed the three ghasts/i.test(text)) return 105;
    if (/I've killed two ghasts, I have another one to kill/i.test(text)) return 100;
    if (/I've killed one ghast, I have another two to kill/i.test(text)) return 95;
    if (/Filliman asked me to kill three ghasts/i.test(text)) return 90;
    if (/'druid pouch' perhaps this will help with the ghasts/i.test(text)) return 85;
    if (/said something about collecting 'natures bounty'/i.test(text)) return 80;
    if (/I need to use the sickle to make the swamp bloom/i.test(text)) return 75;
    if (/Filliman asked me to get a silver sickle|I need to take this silver sickle back to Filliman/i.test(text)) return 70;
    if (/Filliman asked me to meet him in his grotto/i.test(text)) return /I entered Fillimans grotto as he asked me to/i.test(text) ? 65 : 60;
    if (/I need to find 'Something with faith'/i.test(text)) return 50;
    if (/I've cast the bloom spell in the swamp/i.test(text)) return 45;
    if (/I've been blessed at the temple by Drezel/i.test(text)) return 40;
    if (/spell but I need to be blessed at the temple/i.test(text)) return 35;
    if (/Filliman might need my help with his plan/i.test(text)) return 30;
    if (/Perhaps I should try to help Filliman to find his journal|I've found Filliman's journal/i.test(text)) return 25;
    if (/I think I need to convince this poor fellow Tarlock/i.test(text)) return 20;
    if (/I can't really communicate with this spirit/i.test(text)) return 15;
    if (/I need to look for Filliman Tarlock in the Swamps of Mort/i.test(text)) return 10;
    if (/I can start this quest by speaking to Drezel/i.test(text)) return 0;
    return undefined;
}
// quest-druidspirit.ts reads the stage (q.stageFrom('NS_FROM')) and skips each block that the stage shows done.
export function druidspiritFrom(stage: number): number | undefined {
    return stage >= 10 && stage <= 105 ? stage : undefined;
}
const NS = { sickle: 2961, blessed: 2963, pouchEmpty: 2957, pouch: 2958, journal: 2967, spell: 2968, usedSpell: 2969, mushroom: 2970, stem: 2972, pear: 2974 };
// The grotto Search with the silver sickle turns it into the blessed sickle at 70 -> 75 (filliman.rs2:165-195).
// A lost blessed sickle asks for a silver one again: the grotto blesses it (quest_druidspirit.rs2:362-386).
export function druidspiritSpent(stage: number, count?: (id: number) => number): readonly number[] {
    return stage >= 75 && (stage >= 105 || count?.(NS.blessed) !== 0) ? [NS.sickle] : [];
}
// The quest items that a stopped run can hold at each stage: the journal from the grotto tree (25), the bloom spell
// (35-55; the cast turns it into the used spell, quest_druidspirit.rs2:196-233), the fungus (50-55), the blessed sickle
// and the empty pouch (75-85), the swamp's harvest (85) and the filled pouch (90-105). Each ghast that turns visible takes
// a charge, and the last charge leaves the empty pouch (ghast.rs2:204-210), so an account that holds neither asks for both.
export function druidspiritHeld(stage: number, count: (id: number) => number = () => 0): readonly number[] {
    if (stage === 25) return [NS.journal];
    if (stage >= 35 && stage <= 45) return [NS.spell, NS.usedSpell];
    if (stage >= 50 && stage <= 55) return [NS.mushroom, NS.usedSpell, NS.spell];
    if (stage >= 75 && stage <= 80) return [NS.blessed, NS.pouchEmpty];
    if (stage === 85) return [NS.blessed, NS.pouchEmpty, NS.mushroom, NS.stem, NS.pear];
    if (stage >= 90 && stage <= 105) {
        const inPack = [NS.pouch, NS.pouchEmpty].filter((id) => count(id) > 0);
        return [NS.blessed, ...(inPack.length ? inPack : [NS.pouch, NS.pouchEmpty])];
    }
    return [];
}

// quest-eadgar.ts STAGES: the debug stages, then the starts beside Parroty Pete for each journal stage.
export const EADGAR_STAGES = ['start', 'sanfew', 'leg1', 'rack1', 'items', 'robe', 'potion', 'rack2', 'fakeman', 'store',
    'j10', 'j15', 'j20', 'j30', 'j50', 'j60', 'j70', 'j71', 'j80', 'j85', 'j86', 'j87', 'j90', 'j100', 'j101'] as const;
export function eadgarFrom(stage: number): number | undefined {
    const at = EADGAR_STAGES.indexOf(`j${stage}` as (typeof EADGAR_STAGES)[number]);
    return at < 0 ? undefined : at;
}
const EA = { chunks: 2116, vodka: 2015, grain: 1947, chicken: 2138, parrot: 3266, ground: 3264, robe: 3267, potion: 3265, fakeMan: 3268, key: 3269, goutweed: 3261, burnt: 2146 };
// The parrot is caught before Sanfew (quest-eadgar.ts start), Eadgar takes the grain and chickens at 60 -> 70
// (quest_eadgar.rs2:224-357). The logs stay staged: a lost ground thistle needs a fire again. At 71 Eadgar still owes
// part of the grain or the chickens: the sweep stages the full counts, and Eadgar takes only the part that he owes.
// A death drops the parrot. Until Eadgar has seen it (50) the script catches one again, with new chunks and vodka.
export function eadgarSpent(stage: number, held?: (id: number) => number): readonly number[] {
    if (stage >= 70 && stage !== 71) return [EA.chunks, EA.vodka, EA.grain, EA.chicken];
    if (stage < 50 && held?.(EA.parrot) === 0) return [];
    return stage >= 10 ? [EA.chunks, EA.vodka] : [];
}
/**
 * Eadgar's Ruse catches the parrot before Sanfew starts the quest, so the journal of a run that stopped between the two
 * reads "not started". The server gives no second one while the pack or the bank holds it.
 */
export function caughtBeforeStart(quest: string, owned: (id: number) => number): { held: readonly number[]; spent: readonly number[]; start: { x: number; z: number; level: number } } | undefined {
    return quest === 'eadgar' && owned(EA.parrot) > 0 ? { held: [EA.parrot], spent: [EA.chunks, EA.vodka], start: { x: 2899, z: 3429, level: 0 } } : undefined;
}
export function eadgarHeld(stage: number): readonly number[] {
    if (stage >= 10 && stage <= 50) return [EA.parrot, EA.ground];
    if (stage >= 60 && stage <= 71) return [EA.ground, EA.robe];
    if (stage === 80) return [EA.ground, EA.potion];
    if (stage === 86) return [EA.parrot];
    if (stage === 87) return [EA.fakeMan];
    if (stage === 90) return [EA.key, EA.burnt];
    if (stage === 101) return [EA.goutweed];
    return [];
}

// Haunted Mine: %hauntedmine (varp 382), quests/quest_hauntedmine/configs/hauntedmine.constant (the Zealot 1, the
// secondary entrance 3, the lift found 4, the lift used 5, the dark stairs 6, the light stairs 7, the boss 8, the boss
// killed 9, the reward door 10) and quest.constant:30 (complete 11). hauntedmine_journal.rs2 prints one page for each
// stage, and one page for 7 and 8, which the reader gives as 7. The highest stage is tested first, since each page repeats the lower ones.
export function hauntedmineJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 11;
    const stages: Array<[number, RegExp]> = [
        [10, /I used this key to reach the legendary crystals, now I just need/i],
        [9, /I should now find where to use this key/i],
        [7, /I had to use a glowing fungus from the upper levels to light the way/i],
        [6, /The mines are too dark to navigate at this level/i],
        [5, /I managed to start the lift which allowed me to get to the lower levels/i],
        [4, /I have found a lift that looks promising/i],
        [3, /I managed to get into the mines via a thin tunnel/i],
        [1, /I need to find some way, other than the sealed main entrance/i],
        [0, /I can start this quest by speaking to the Saradominist/i],
    ];
    return stages.find(([, re]) => re.test(text))?.[0];
}

// The lift key opens the valve (hauntedmine_lift.rs2:72-91) until the lift is used (5), after which the lift needs no
// power (:8-16); the Zealot gives another to a pickpocket whatever the bank holds (zealot.rs2:287-303). A glowing
// fungus lights both dark stairs at each stage (hauntedmine_darkstairs.rs2), so a kept one spares the cart puzzle. The
// reward key opens the reward door (hauntedmine_crystals.rs2:6-29).
export function hauntedmineHeld(stage: number): readonly number[] {
    return [...(stage >= 1 && stage < 5 ? [4078] : []), ...(stage >= 3 ? [4075] : []), ...(stage >= 9 ? [4077] : [])];
}

/** The runes of the Treus fight, which a stage after the fight does not stage. */
export function hauntedmineSpent(stage: number): readonly number[] {
    return stage >= 9 ? [565, 556] : [];
}

/**
 * A stop in the Treus fight leaves the account on the boss level (treus.ts onTreusFloor), and a login there wakes a new
 * ghost with the key. The walk out of the mine, the bank pass and the way back take about 1,000 ticks. The account goes
 * on in place with the chisel, the staff of fire, the runes for a fight and the food for the worst one. After the fight
 * (9) it needs the chisel, the reward key and, before the dark stairs west, the fungus.
 */
export function hauntedmineInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (stage >= 9) {
        const room = mineEndRoom(here);
        if (!room || !held(1755)) return undefined;
        if (room === 'crystals') return stage;
        if (room === 'reward-side') return held(4077) ? stage : undefined;
        // The boss key gives another reward key (hauntedmine_boss_ghost.rs2:18-31).
        return held(4075) ? stage : undefined;
    }
    if ((stage !== 7 && stage !== 8) || !onTreusFloor(here)) return undefined;
    // The fight casts the dearest spell first (quest-hauntedmine.ts spellFor), so each stack takes its air before the next.
    let air = held(556), casts = 0;
    for (const [rune, each] of [[565, 5], [560, 4], [562, 3], [558, 2]] as const) {
        const n = Math.min(held(rune), Math.floor(air / each));
        casts += n;
        air -= n * each;
    }
    return held(1755) > 0 && held(1387) > 0 && casts >= TREUS_CASTS && treusCovered(60, mealIds().map(id => ({ id, count: held(id) }))) ? stage : undefined;
}
/** The casts that a fight in place needs. A live fight with a second round took 29 (sweep.ts). */
const TREUS_CASTS = 30;

// Troll Romance: %troll_love (varp 385), quests/quest_troll_love/configs/quest_troll_love.constant (complete 45);
// troll_love_journal.rs2 prints the current stage's line in @dbl@ after the struck-through ones.
export function trollloveJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 45;
    if (/I should talk to Ug to get my reward/i.test(text)) return 40;
    if (/I have to defeat Arrg/i.test(text)) return 35;
    if (/I should give the Trollweiss to Ug/i.test(text)) return 30;
    if (/I need to get the Trollweiss from the plateau/i.test(text)) return 25;
    if (/I need to get wax, swamp tar and a cake tin/i.test(text)) return 22;
    if (/I need some yew or maple logs, an iron bar and rope/i.test(text)) return 20;
    if (/I should talk to Dunstan about the sled/i.test(text)) return 15;
    if (/I should ask someone about Trollweiss/i.test(text)) return 10;
    if (/I should speak to Aga/i.test(text)) return 5;
    if (/I can start this quest by speaking to Ug/i.test(text)) return 0;
    return undefined;
}
// quest-trolllove.ts STAGES (one block each, in order; every start is beside Ug, the preset tile).
export const TROLLLOVE_STAGES = ['start', 'aga', 'tenzing', 'dunstan', 'dunstan-back', 'wax', 'cave', 'flower', 'arrg', 'ugend'] as const;
const TROLLLOVE_FROM: Readonly<Record<number, (typeof TROLLLOVE_STAGES)[number]>> = {
    5: 'aga', 10: 'tenzing', 15: 'dunstan', 20: 'dunstan-back', 22: 'wax', 25: 'cave', 30: 'flower', 35: 'arrg', 40: 'ugend',
};
export function trollloveFrom(stage: number): number | undefined {
    const name = TROLLLOVE_FROM[stage];
    return name === undefined ? undefined : TROLLLOVE_STAGES.indexOf(name);
}
// Dunstan takes the logs, iron bar and rope for the sled (22); the sled wax takes the wax and the swamp tar and gives
// the cake tin back (quest_troll_love.rs2:67-98).
const TL = { sled: 4083, waxed: 4084, sledWax: 4085, flower: 4086 };
// What a death took is made again until Ug has the flower (30): Dunstan makes another sled of new materials
// (death_smithy.rs2 trollromance_dunstan_lost_sled, trollromance_dunstan_another_sled), and a lost flower takes another ride.
export function trollloveSpent(stage: number, count?: (id: number) => number): readonly number[] {
    const sled = [1517, 2351, 954], wax = [30, 1939];
    if (stage < 22) return [];
    if (!count) return stage >= 25 ? [...sled, ...wax] : sled;
    if (stage >= 35 || count(TL.waxed) > 0 || (stage === 30 && count(TL.flower) > 0)) return [...sled, ...wax];
    return [...(count(TL.sled) > 0 ? sled : []), ...(count(TL.sledWax) > 0 ? wax : [])];
}
export function trollloveHeld(stage: number): readonly number[] {
    if (stage < 22 || stage > 30) return [];
    return [TL.sled, TL.sledWax, ...(stage >= 25 ? [TL.waxed] : []), ...(stage === 30 ? [TL.flower] : [])];
}
/** A run with no sled starts at Dunstan's smithy in Burthorpe. The preset start beside Ug is the wrong side of the mountain. */
export function trollloveStart(stage: number, count: (id: number) => number): { x: number; z: number; level: number } | undefined {
    const lost = stage >= 22 && stage <= 30 && ![TL.sled, TL.waxed, ...(stage === 30 ? [TL.flower] : [])].some((id) => count(id) > 0);
    return lost ? { x: 2921, z: 3570, level: 0 } : undefined;
}

// In Search of the Myreque: %routequest (varp 387), quests/quest_routequest/configs/quest_routequest.constant (Vanstrom
// 5, Cyreg 10 and 15, the planks 20, the Hollows 25, the guard 52, the questions 55, the hideout 60, Veliaf 65, the
// cutscene 70, the ambush 80, the hellhound 85, the exit route 90, the wall 95, the ladder 97, the stranger 100) and
// quest.constant:70 (complete 105). routequest_journal.rs2 adds a line for each stage reached, so the reader tests the
// highest stage first. The journal shows 100 as 97: the stranger's talk queues the completion. At 65 it shows the five
// members (%routequest_myreque_bits, varp 389) only once all are met: the reader gives that state as 66.
export const ROUTEQUEST_MET = 66;
export function routequestJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 105;
    const stages: Array<[number, RegExp]> = [
        [97, /I climbed out of the basement of the Inn to find myself/i],
        [95, /I should try to find a way up to the surface/i],
        [90, /he says I can get into the basement of the Inn through a secret wall/i],
        [85, /I killed the hell hound and saved the rest of the Myreque/i],
        [80, /I have to try and kill the hell hound/i],
        [70, /I tried talking to Veliaf but he was still busy/i],
        [ROUTEQUEST_MET, /I've introduced myself to all the members now/i],
        [65, /he's asked me to introduce myself to the other members/i],
        [60, /I need to look for the members of the Myreque now/i],
        [55, /I need to find the entrance to the Myreque's hideout/i],
        [52, /asked me to answer some questions before he'll let me/i],
        [25, /I borrowed the boat and travelled to the 'Hollows'/i],
        [20, /The boatman won't take me to the Myreque but I can use his boat/i],
        [15, /I've persuaded the boatman to help me find the Myreque/i],
        [10, /The boatman won't take me to the Myreque's hideout/i],
        [5, /Vanstrom Klause asked me to take some weapons/i],
        [0, /I can start this quest by talking to a stranger/i],
    ];
    return stages.find(([, re]) => re.test(text))?.[0];
}

// The blessed sickle fills the druid pouch for Cyreg (20); the planks, the steel nails and the hammer repair the bridge
// rungs (52, routequest_hollow.rs2:126-185); the six steel weapons go to Veliaf (70). The pouch stays: it keeps the
// ghasts off the food on the walk through Mort Myre to Cyreg's boat, the only way back to the Hollows.
export function routequestSpent(stage: number): readonly number[] {
    return [...(stage >= 20 ? [2963] : []), ...(stage >= 52 ? [960, 1539, 2347] : []), ...(stage >= 70 ? [1295, 1281, 1207, 1424, 1339] : [])];
}

// The Grand Tree: %grandtree, varp 150 (quest_grandtree.constant: 10 started, 20 Hazelmere, 30 told Narnode, 40 Glough,
// 50 prisoner found, 60 Charlie, 70 journal found, 80 out of prison, 90 lumber order, 100 Charlie's clue, 110 invasion
// plans, 120 twigs, 130 trapdoor open, 140 demon dead, 150 searching the roots; quest.constant complete 160). The lines
// of grandtree_journal.rs2 that only each stage shows, from the highest down (lower stages repeat older lines struck out).
export function grandtreeJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 160;
    if (/King Narnode has seen the light\. I (?:need to find|have found) a Daconia/i.test(text)) return 150;
    if (/He should be in these caves somewhere/i.test(text)) return 140;
    if (/I should investigate what's behind the trap door/i.test(text)) return 130;
    if (/isn't convinced but gave me some twigs/i.test(text)) return 120;
    if (/I should talk to the King and see what he says/i.test(text)) return 110;
    if (/has suggested I ask Anita for the keys/i.test(text)) return 100;
    if (/I have an invoice that the foreman had/i.test(text)) return 90;
    if (/has told me to use the glider/i.test(text)) return 80;
    if (/I found Glough's journal in his tree house/i.test(text)) return 70;
    if (/I spoke to Charlie and agreed to search Glough's house/i.test(text)) return 60;
    if (/said I can speak to Charlie, the prisoner/i.test(text)) return 50;
    if (/he blames it on humans\. Maybe I should have a chat/i.test(text)) return 40;
    if (/The King wants me to tell Glough about the Daconia rocks/i.test(text)) return 30;
    if (/gave me a message that I need to translate/i.test(text)) return 20;
    if (/He has asked me to take a sample of bark/i.test(text)) return 10;
    if (/I can start this quest at the Grand Tree/i.test(text)) return 0;
    return undefined;
}
// Quest items that a later talk checks: Hazelmere takes the bark at 10 (hazelmere.rs2), Narnode the invasion plans at
// 110 and the Daconia rock at 150 (king_narnode.rs2); the twigs go on the pillars at 120. The journal, the scroll and
// the lumber order are only read: no talk checks them.
export const grandtreeHeld = (stage: number): readonly number[] =>
    stage === 10 ? [783] : stage === 110 ? [794] : stage === 120 ? [789, 790, 791, 792] : stage === 150 ? [793] : [];
// The places a stop leaves the account where no walk reaches a bank: the prison cell at the top of the Grand Tree
// (^grandtree_jail_coord 2464,3496,3: login.rs2 spawns Charlie there, and his talk lets the player out), Karamja after
// the glider (the shipyard), and the roots under the tree (Glough's trapdoor is the way in from 130 on).
export function grandtreeAway(here: { x: number; z: number; level: number }): 'jail' | 'karamja' | 'roots' | undefined {
    if (here.level === 3 && here.x >= 2462 && here.x <= 2464 && here.z >= 3494 && here.z <= 3498) return 'jail';
    if (here.level === 0 && here.x >= 2880 && here.x <= 3010 && here.z >= 3000 && here.z <= 3090) return 'karamja';
    if (here.level === 0 && here.x >= 2430 && here.x <= 2500 && here.z >= 9850 && here.z <= 9910) return 'roots';
    return undefined;
}
export function grandtreeInPlace(stage: number, here: { x: number; z: number; level: number }): number | undefined {
    const away = grandtreeAway(here);
    // At 80 the guard lets no player out of the stronghold gate (gnome_gate.rs2 gnome_areagate): only the glider leaves it.
    if (stage === 80 && here.x >= 2369 && here.x <= 2505 && here.z >= 3385 && here.z <= 3524) return stage;
    return (away === 'jail' && stage === 70) || (away === 'karamja' && (stage === 80 || stage === 90))
        || (away === 'roots' && (stage === 140 || stage === 150)) ? stage : undefined;
}

// Fishing Contest: %fishingcompo (quest_fishingcompo.constant; complete 5). At 2 and 3 the account has entered the
// contest. Morris lets a pass in again at each stage (quest_fishingcompo.rs2:35-44), and the server keeps the paid fee, the
// catches and the garlic, so a run outside the fence goes on through the gate. From inside, the gate opens Bonzo's "calling
// it quits" choice (:22-29), which no walk answers: leaveFishingContest (sweep-travel.ts) takes a run without its kit out.
export function fishingcompoJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 5;
    if (/I easily won the contest by catching some Giant Carp\. I should take the Trophy/i.test(text)) return 4;
    if (/My fishing spot in the contest is next to the pipes/i.test(text)) return 3;
    if (/My fishing spot in the contest is next to the willow tree/i.test(text)) return 2;
    if (/They gave me a Fishing Contest Pass to enter the contest/i.test(text)) return 1;
    if (/I can start this quest by speaking to the Dwarves/i.test(text)) return 0;
    return undefined;
}
export function fishingcompoFrom(stage: number): number | undefined {
    return stage >= 1 && stage <= 4 ? stage : undefined;
}
/** The ground of the contest, from Morris's gate at 2642,3442 to the pipes. */
export const inFishingContest = (here: { x: number; z: number; level: number }): boolean =>
    here.level === 0 && here.x >= 2632 && here.x <= 2642 && here.z >= 3436 && here.z <= 3446;
const RED_VINE_WORM = 25, RAW_GIANT_CARP = 338;
/** The worm that catches the giant carp, or the carp. */
export const contestCatch = (held: (id: number) => number): number[] => [RED_VINE_WORM, RAW_GIANT_CARP].filter((id) => held(id) > 0);
/**
 * A stop inside the contest goes on where it stands. The run needs the rod, and the vine worm or the giant carp that it
 * caught; before the entry it also needs the garlic and Bonzo's fee.
 */
export function fishingcompoInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (stage < 1 || stage > 3 || !inFishingContest(here) || held(307) === 0) return undefined;
    if (stage === 1) return held(RED_VINE_WORM) > 0 && held(1550) > 0 && held(995) >= 5 ? 1 : undefined;
    return contestCatch(held).length > 0 && (stage === 3 || held(1550) > 0) ? stage : undefined;
}

// Monk's Friend: %drunkmonkquest (quest_drunkmonk.constant: Omad 10, blanket 20, Cedric 30, water 40, given water 50,
// fixing cart 60, fixed cart 70; quest.constant complete 80). drunkmonk_journal.rs2 shows the same text at 50 and 60,
// and Cedric's talk handles both (brother_cedric.rs2 cedric_fix_cart, cedric_get_wood), so the reader returns 50.
// The hidden ladder at the ring of stones appears on zone entry at 10 and later (quest_drunkmonk.rs2:11-13).
export function drunkmonkJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 80;
    if (/Brother Cedric said that I should tell Brother Omad/i.test(text)) return 70;
    if (/He needs some wood for his cart/i.test(text)) return 50;
    if (/I need to take him a jug of water/i.test(text)) return 40;
    if (/I agreed to find Brother Cedric/i.test(text)) return 30;
    if (/I found the secret cave and gave back the blanket/i.test(text)) return 20;
    if (/I need to find a secret cave/i.test(text)) return 10;
    if (/I can start this quest by speaking to Brother Omad/i.test(text)) return 0;
    return undefined;
}
const DRUNKMONK_BLANKET = 90;
const DRUNKMONK_WATER = 1937;
const DRUNKMONK_LOGS = 1511;
export function drunkmonkSpent(stage: number): readonly number[] {
    return stage >= 70 ? [DRUNKMONK_WATER, DRUNKMONK_LOGS] : stage >= 50 ? [DRUNKMONK_WATER] : [];
}

// Sea Slug: %seaslugquest (quest_seaslug.constant: started 1, spoken Holgart 2, boat repaired 3, spoken Kennith 4, sailed
// to Kent 5, spoken Kent 6, lit torch 7, Kennith needs an escape 8, panel opened 9, Kennith needs a path 10, saved
// Kennith 11; quest.constant complete 12). The lines of seaslug_journal.rs2 that each stage adds, from the highest down.
// The journal shows the same text at 4 and 5 and at 8 and 9: the reader returns the lower stage, and the script takes
// both (quest-seaslug.ts: Holgart rows to the island at 4 and 5, the panel says "nothing interesting" at 9).
export function seaslugJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 12;
    if (/I need to take the boat back to shore and talk to Caroline/i.test(text)) return 11;
    if (/Kennith can't get downstairs without some help/i.test(text)) return 10;
    if (/I've created an opening to let Kenneth escape/i.test(text)) return 8;
    if (/Kennith won't go near the Sea Slugs/i.test(text)) return 7;
    if (/I should find a way of lighting this damp torch/i.test(text)) return 6;
    if (/I've found Kennith, he's hiding behind some boxes/i.test(text)) return 4;
    if (/I gave Holgart the Swamp Paste/i.test(text)) return 3;
    if (/I've spoken to Holgart, but his boat is broken|I need to take the Swamp Paste to Holgart/i.test(text)) return 2;
    if (/I need to talk to Holgart/i.test(text)) return 1;
    if (/I can start this quest by speaking to Caroline/i.test(text)) return 0;
    return undefined;
}
const SEASLUG_PASTE = 1941;
const SEASLUG_DRY_STICKS = 1468;
const SEASLUG_TORCH = 596;
// The paste goes to Holgart at 2. The dry sticks light the torch from 4 to 10 (the platform has more), and Bailey gives
// a torch only from 6 to 9 (bailey.rs2), so at 10 the account needs its own (the boat puts a lit torch out).
export const seaslugSpent = (stage: number): readonly number[] => (stage >= 3 ? [SEASLUG_PASTE] : []);
export const seaslugHeld = (stage: number): readonly number[] =>
    stage >= 4 && stage <= 10 ? [SEASLUG_DRY_STICKS, ...(stage >= 6 ? [SEASLUG_TORCH] : [])] : [];
// The platform (two floors) and Kent's island lie in map square 43_51 (^seaslug_platform_coord, ^seaslug_island_coord).
export const seaslugAtSea = (here: { x: number; z: number }): 'platform' | 'island' | undefined =>
    here.x >= 2790 && here.x <= 2810 && here.z >= 3310 && here.z <= 3330 ? 'island'
        : here.x >= 2755 && here.x <= 2792 && here.z >= 3266 && here.z <= 3296 ? 'platform' : undefined;

// Big Chompy Bird Hunting: %chompybird (varp 293; quest_chompybird.constant: started 5, arrows given 10, toad questions
// 15, rock off the chest 20, toad shown 25, toad dropped 30, chompy spawned 35, Rantz missed 40, bow lent 45, chompy
// killed 50, told to cook 55, cooked 60; quest.constant complete 65). chompybird_journal.rs2 shows the same lines at
// 15 and 20, at 30 and 35, and at 40 and 45, so the reader returns the lower stage: Rantz's talk and the script handle
// both (rantz.rs2 rantz_main_dialogue). Rantz, Bugs and Fycie repeat their seasonings at 55 (rantz_tell_chompy_flavour,
// bugs.rs2, fycie.rs2).
export function chompybirdJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 65;
    if (/I've cooked the chompy for that cheeky ogre/i.test(text)) return 60;
    if (/I showed Rantz the chompy\. He seemed quite impressed/i.test(text)) return 55;
    if (/I've killed a chompy bird!/i.test(text)) return 50;
    if (/doesn't seem to be a very good shot/i.test(text)) return 40;
    if (/I dropped a fatsy toady on the spot Rantz showed me/i.test(text)) return 30;
    if (/I managed to trap some 'fatsy toadies'/i.test(text)) return 25;
    if (/Rantz told me 'fatsy toadies' grow fat on swamp gas/i.test(text)) return 15;
    if (/It turned out that 'stabbers' are a kind of specially made/i.test(text)) return 10;
    if (/I agreed to get Rants some/i.test(text)) return 5;
    if (/I can start this quest by speaking to the ogre Rantz/i.test(text)) return 0;
    return undefined;
}
const CHOMPY_KIT = [946, 1755, 2862, 2859, 314, 2866, 1942, 1957, 2128, 1965, 1982, 1573];
// The achey log, the wolf bones, the feathers and the bronze axe for the wolves make the arrows for Rantz (10); at 60
// only the cooked chompy is left to hand over. Without them in spent, a resume fetched an axe from a spawn (889 ticks,
// hosted run 50345252585 extra:sweep-chompybird-resume-60) and killed for 60 feathers (900 ticks, run 50345968850
// extra:sweep-chompybird-resume-55-raw). The hunt keeps the 50 worn ogre arrows.
const CHOMPY_ARROW_KIT = [2862, 2859, 1351, 314];
/** The ogre arrows that the hunt makes at a time (quest-chompybird.ts makeOgreArrows). A death can leave one of a stack. */
const CHOMPY_HUNT_ARROWS = 4;
/** The cooked chompy is lost at 60: the hunt, the seasonings and the roast come again (raw_chompy.rs2:41-45). */
const chompyLost = (stage: number, count?: (id: number) => number): boolean => stage >= 60 && count !== undefined && count(2882) === 0;
export function chompybirdSpent(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 60 && !chompyLost(stage, count)) return [...CHOMPY_KIT, 1351];
    // With too few ogre arrows left, the hunt makes new ones.
    return stage < 10 || (count !== undefined && count(2866) < CHOMPY_HUNT_ARROWS && count(2876) === 0) ? [] : CHOMPY_ARROW_KIT;
}
/** From 45 Rantz sells another ogre bow for 500 to 550 coins (rantz.rs2:2-21). */
export const chompybirdExtra = (stage: number, count: (id: number) => number = () => 1): readonly { id: number; count: number }[] =>
    stage >= 45 && count(2883) === 0 && count(2876) === 0 && (stage < 60 || chompyLost(stage, count)) ? [{ id: 995, count: 550 }] : [];
// The bellows (the chest gives none while one is held or banked, ogre_chest.rs2), Rantz's bow (from 45 he sells another
// only for coins, rantz.rs2:2-21), the raw chompy, and at 60 the cooked one.
// The onion, the equa leaves and the tomato: this engine's random(1) is always 0, so the ogres ask for no other seasoning
// (sweep-plan.ts CHOMPY_NEVER_ASKED).
const CHOMPY_SEASONINGS = [1957, 2128, 1982];
/**
 * In the hills around Rantz (the wolves, the swamp bubbles, the clearing) and in his cave the script goes on where it stands
 * when the pack holds what the stages left need. The Yanille bank and a new load of feathers cost 469 ticks. From 25 the account
 * has had the bellows, and from 50 the bow. One that is not in the pack or worn can be in the bank, where the chest and Rantz
 * give no second one, so the hunt then starts with a bank pass.
 */
export function chompybirdInPlace(stage: number, here: { x: number; z: number }, held: (id: number) => number): number | undefined {
    const within = (x0: number, x1: number, z0: number, z1: number) => here.x >= x0 && here.x <= x1 && here.z >= z0 && here.z <= z1;
    if (stage < 5 || !(within(2580, 2680, 2930, 3020) || within(2624, 2687, 9344, 9407))) return undefined;
    if (stage >= 60) return held(2882) > 0 ? stage : undefined;
    if (!CHOMPY_SEASONINGS.every((id) => held(id) > 0)) return undefined;
    if (stage >= 50 && held(2876) > 0) return stage;
    if (stage >= 25 && ![2871, 2872, 2873, 2874].some((id) => held(id) > 0)) return undefined;
    if (stage >= 50 && held(2883) === 0) return undefined;
    // Knife, chisel and bronze axe make arrows of the headless ones and of four feathers each (prep-utils.ts chompyNeedArrows).
    const arrows = held(2866);
    const craftable = [946, 1755, 1351].every((id) => held(id) > 0) ? held(2865) + Math.floor(held(314) / 4) : 0;
    if (stage < 10) return craftable > 0 && arrows + craftable >= 9 ? stage : undefined;
    return held(2876) > 0 || arrows + craftable >= CHOMPY_HUNT_ARROWS ? stage : undefined;
}
export function chompybirdHeld(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 60) return chompyLost(stage, count) ? [2882, 2871, 2872, 2873, 2874, 2883, 2876] : [2882];
    return [
        ...(stage >= 15 ? [2871, 2872, 2873, 2874] : []),
        ...(stage >= 40 ? [2883] : []),
        ...(stage >= 50 ? [2876] : []),
    ];
}

// Sheep Shearer: %sheep (quest_sheep.constant: started 1, last wool 20; quest.constant complete 22). The journal names
// the balls still owed: 20 - (%sheep - 1) (sheep_journal.rs2:13-15).
export function sheepJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 22;
    const owed = text.match(/I need to collect (\d+) more balls of wool/i);
    if (owed) {
        const stage = 21 - Number(owed[1]);
        return stage >= 1 && stage <= 20 ? stage : undefined;
    }
    if (/I can start this quest by speaking to Farmer Fred/i.test(text)) return 0;
    return undefined;
}

// The Dig Site: %itexamlevel (quest_itexam.constant; quest.constant complete 9). itexam_journal.rs2 prints a distinct
// line for the current stage, except stage 5, whose line differs from the passed one only in colour.
export function digJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 9;
    if (currentLine('I should look for an interesting find').test(body)) return 8;
    if (currentLine('I need to ignite the explosive compound').test(body)) return 7;
    if (currentLine('I need to investigate the dig shafts').test(body)) return 6;
    if (currentLine('I need a find from the site to impress').test(body)) return 5;
    if (/I need to study for my third exam/i.test(text)) return 4;
    if (/I need to study for my second exam/i.test(text)) return 3;
    if (/I need to study for my first exam/i.test(text)) return 2;
    if (currentLine('I need to return the letter of recommendation').test(body) || currentLine('I should take the letter').test(body)) return 1;
    if (/I can start this quest by speaking to the Examiner/i.test(text)) return 0;
    return undefined;
}
// quest-dig.ts ORDER (DIG_FROM): every start is beside the examiner. Stage 1 runs the first block, which skips the
// letter and the curator when the pack holds the stamped letter. At 6 the script reads from the winch itself whether it
// holds a rope.
export const DIG_STAGES = ['', 'errands', 'e2', 'e3', 'talisman', 'cave', 'ignite', 'tablet'] as const;
export function digFrom(stage: number): number | undefined {
    return stage >= 1 && stage <= 8 ? stage - 1 : undefined;
}
const DIG = { letter: 682, stamped: 683, jar: 669, brush: 670, trowel: 676, talisman: 681, cert1: 691, cert2: 692, cert3: 693,
    invite: 696, tablet: 699, powder: 700, nitrate: 701, liquid: 702, nitro: 703, ground: 704, mix1: 705, mix2: 706, compound: 707, root: 708, key: 709, uncutOpal: 1625, opal: 1609, tea: 1978, chisel: 1755, rope: 954, vial: 229, charcoal: 973,
    pestle: 233, tinderbox: 590, law: 563, air: 556, fire: 554 };
const DIG_LIQUID = [DIG.liquid, DIG.nitro, DIG.mix1, DIG.mix2, DIG.compound];
// Student 2 takes the opal at 4 -> 5 (student2.rs2:253-283); the opal is not staged, so nothing is spent before 5.
export function digHeld(stage: number, held: (id: number) => number = () => 0): readonly number[] {
    if (stage === 1) return [DIG.letter, DIG.stamped, DIG.jar];
    if (stage === 2) return [DIG.jar, DIG.brush, DIG.opal, DIG.uncutOpal];
    if (stage === 3 || stage === 4) return [DIG.jar, DIG.brush, DIG.trowel, DIG.liquid, DIG.nitro, DIG.ground, DIG.uncutOpal, DIG.opal];
    if (stage === 5) return [DIG.jar, DIG.brush, DIG.trowel, DIG.talisman, DIG.invite, DIG.liquid, DIG.nitro, DIG.ground, ...digCharcoal(held).filter((id) => id !== DIG.jar)];
    if (stage === 6) return [DIG.trowel, DIG.key, DIG.root, DIG.powder, DIG.nitrate, DIG.ground, ...DIG_LIQUID, ...digCharcoal(held)];
    if (stage === 8) return [DIG.tablet];
    return [];
}
/** The specimen tray gave the charcoal: a bank pass that stores it costs the sifting again, which takes the specimen jar. */
const digCharcoal = (held: (id: number) => number): readonly number[] => ([DIG.ground, DIG.mix2, DIG.compound].some((id) => held(id) > 0) ? [] : held(DIG.charcoal) > 0 ? [DIG.charcoal] : [DIG.charcoal, DIG.jar]);
/**
 * Whether stage 6 needs one rope and not the two of the kit. Each winch keeps its rope (area_digsite.rs2 [oplocu,digwinch1],
 * [oplocu,digwinch2]): a pack with one rope has tied winch 2, and the compound comes after winch 2.
 */
const digOneRope = (stage: number, held: (id: number) => number): boolean => stage === 6 && (held(DIG.compound) > 0 || held(DIG.rope) === 1);
/** The rope of winch 1. The client does not get %itexam_bits, so it is asked for until the compound is on the bricks. */
export const digExtra = (stage: number, held: (id: number) => number = () => 0): readonly { readonly id: number; readonly count: number }[] =>
    digOneRope(stage, held) ? [{ id: DIG.rope, count: 1 }] : [];
/** What a stage no longer needs from the kit. A pack that a death emptied gets both ropes again. digExtra asks for the last one. */
export function digSpent(stage: number, held: (id: number) => number = () => 0): readonly number[] {
    if (stage < 6) return [];
    const surface = [DIG.tea, DIG.opal, DIG.chisel, DIG.law, DIG.air, DIG.fire];
    if (stage > 6) return [...surface, DIG.rope, DIG.vial, DIG.charcoal, DIG.pestle, ...(stage > 7 ? [DIG.tinderbox] : [])];
    const any = (ids: readonly number[]) => ids.some((id) => held(id) > 0);
    return [...surface, ...(digOneRope(stage, held) ? [DIG.rope] : []), ...(any(DIG_LIQUID) ? [DIG.vial] : []),
        ...(any([DIG.ground, DIG.mix2, DIG.compound]) ? [DIG.charcoal, DIG.pestle] : [])];
}
/** A stop in a cave of the dig (maps m52_152 and m52_153) goes on there when the pack holds what the rest of it takes. */
export function digInPlace(stage: number, here: { x: number; z: number }, held: (id: number) => number): number | undefined {
    if (stage < 6 || stage > 8 || here.x < 3328 || here.x > 3391 || here.z < 9728 || here.z > 9855) return undefined;
    if (stage < 8 && held(DIG.tinderbox) === 0) return undefined;
    return stage > 6 || DIG_LIQUID.some((id) => held(id) > 0) ? digFrom(stage) : undefined;
}

// Watch Tower: %itwatchtower (quest_itwatchtower.constant; quest.constant complete 13). quest-itwatchtower.ts gates its
// steps on items, places and dialogue text, not on %itwatchtower_bits or %gutanoth_gold, which the journal shows only in
// part: it resumes at 1 (the fingernails) and 11 (the lever), and the stages between refuse.
export function itwatchtowerJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 13;
    if (/Now I need to throw the lever to activate the shield/i.test(text)) return 11;
    if (/I have made the ogre potion\. I gave the potion to the wizard/i.test(text)) return 10;
    if (/I tried to defeat the shamans, but they are protected/i.test(text)) return 9;
    if (/I need to defeat the ogre shamans and find the other crystals/i.test(text)) return 8;
    if (/the other crystals are in the shamans' enclave/i.test(text)) return 7;
    if (/I have solved the guard's puzzle/i.test(text)) return 6;
    if (/Some guards gave me a puzzle to solve/i.test(text)) return 5;
    if (/I gave the ogre relic to the north west guard/i.test(text)) return 4;
    if (/Now I need to deal with the tribal ogres/i.test(text)) return 2;
    if (currentLine('I accepted the challenge of finding the lost').test(body)) return 1;
    if (/I can start this quest by speaking to the Watchtower wizard/i.test(text)) return 0;
    return undefined;
}
// The three ogre tasks of stage 2 (itwatchtower_journal.rs2:62-88): open, asked (the ogre named its price) or done.
// Undefined until the journal shows the stage-2 heading, so an unloaded journal never reads as all open.
export type WatchtowerOgreTask = 'open' | 'asked' | 'done';
export type WatchtowerOgreTasks = { readonly og: WatchtowerOgreTask; readonly grew: WatchtowerOgreTask; readonly toban: WatchtowerOgreTask };
export function itwatchtowerOgreTasks(body: string): WatchtowerOgreTasks | undefined {
    const text = journalText(body);
    if (!/Now I need to deal with the tribal ogres/i.test(text)) return undefined;
    const task = (done: RegExp, asked: RegExp): WatchtowerOgreTask => done.test(text) ? 'done' : asked.test(text) ? 'asked' : 'open';
    return {
        og: task(/I returned Og's stolen gold/i, /Og wants me to retrieve his stolen gold|I have Og's stolen gold/i),
        grew: task(/I knocked out one of Gorad's teeth and gave it to Grew/i, /Grew wants me to give him one of Gorad's teeth|I have one of Gorad's teeth/i),
        toban: task(/I gave the bones to Toban/i, /Toban wants the bones of an adult dragon|I have the dragon bones; I should give them to Toban/i),
    };
}
export function itwatchtowerFrom(stage: number): number | undefined {
    return stage === 1 || stage === 11 ? stage : undefined;
}
// The direct run (aio-quester.ts itwatchtower, after watchtower-prep.ts stages the quest items of a stopped run) goes on
// from every stage: quest-itwatchtower.ts gates each block on its stage. Stage 2 also reads the ogre tasks.
export function itwatchtowerDirectFrom(stage: number): number | undefined {
    return stage >= 2 && stage <= 10 ? stage : itwatchtowerFrom(stage);
}
// Whether the potion for the shamans needs no more parts: the wizard's magic potion (2395) or the crystal that it won
// (2382) is there. The wizard makes a lost potion again at 10 (watchtower_wizard.rs2:298-307, 403-406).
export function itwatchtowerBrewed(stage: number, count?: (id: number) => number): boolean {
    return stage >= 11 || (stage === 10 && [2395, 2382].some((id) => (count?.(id) ?? 0) > 0));
}
// Toban takes the dragon bone for a relic part (toban.rs2:39) before 3, the city guard the death rune before 6
// (city_guard.rs2:50-52), the east gate the gold bar before the mad skavid's crystal, 7 (ogre_guard.rs2:11), and the
// potion the guam, the water, the bat bones and the berries. Each crossing to Grew's island takes a rope
// (quest_itwatchtower.rs2:301): after the relic the script crosses only for berries that the account does not hold.
export function itwatchtowerSpent(stage: number, count?: (id: number) => number): readonly number[] {
    const brewed = itwatchtowerBrewed(stage, count);
    // Grew gives his crystal again on the island (grew.rs2), so an account that lost it crosses once more.
    const crossed = (brewed || (stage >= 3 && (count?.(247) ?? 0) > 0)) && !(stage >= 3 && stage < 11 && count?.(2380) === 0);
    return [...(stage >= 3 ? [536] : []), ...(crossed ? [954] : []), ...(stage >= 6 ? [560] : []), ...(stage >= 7 ? [2357] : []),
        ...(brewed ? [249, 227, 2391, 247] : [])];
}
// The fingernails for the wizard (1), Grew's crystal from the relic on, the relic itself (3), the city guard's map (6),
// the mad skavid's crystal (7) and the four crystals for the lever (11, quest_itwatchtower.rs2:518).
export function itwatchtowerHeld(stage: number): readonly number[] {
    if (stage === 1) return [2384];
    if (stage === 11) return [2380, 2381, 2382, 2383];
    return stage < 3 || stage > 11 ? [] : [2380, ...(stage === 3 ? [2372] : []), ...(stage >= 6 ? [2376] : []), ...(stage >= 7 ? [2381] : [])];
}

// Tai Bwo Wannai Trio: %tbwt_main (varp 320), quests/quest_tbwt/configs/quest_tbwt.constant (started 3,
// completed_all_brothers 4). Each brother and Lubufu prints its own lines once its track leaves unknown
// (tbwt_journal.rs2:92-235). The script gives Tamayu, Tiadeche (who asks for the manual) and Lubufu their parts before
// Tinsay (quest-tbwt.ts steps 4-8), so a run that stops later leaves a journal with all three done. Those journals
// name the script's late steps (TBWT_LATE), and a journal with Tamayu or Tiadeche half done names a middle step
// (TBWT_MID). The script takes both as its FROM value. Any other brother progress is -1, which tbwtFrom refuses. The
// quest's end is TBWT_COMPLETE, above every late step.
export const TBWT_MID = {
    // Tamayu showed his hunt: the potion, the poisoned spear and the hunt that kills the Shaikahan.
    tamayuHunt: 20,
    // Tamayu has the spear (and the potion, which the script gives first): the hunt that kills the Shaikahan.
    tamayuArmed: 21,
    // Tamayu is done: the sandwich with his monkey skin, then Tiadeche from his intro.
    tiadeche: 30,
    // Tiadeche waits for his first catch, and his talk no longer gives the intro (tbwt_tiadeche.rs2): the loaded vessel.
    tiadecheVessel: 31,
    // Tiadeche has the vessel: the talk that ends with his request for the manual.
    tiadecheTalk: 32,
} as const;
export const TBWT_LATE = {
    // Marinate the bones, then Tinsay from his intro: the rum, the sandwich, the bones and the vessel for the manual.
    tinsayIntro: 40,
    // Tinsay asked for the rum, and his talk no longer gives the intro (tbwt_tinsay.rs2 tbwt_tinsay_have_you_found).
    tinsayRum: 41,
    // Tinsay took the rum: the sandwich, the bones and the vessel.
    tinsaySandwich: 42,
    // Tinsay took the sandwich: the bones and the vessel.
    tinsayBones: 43,
    // Tinsay is done: the vessel for the manual.
    tinsayManual: 44,
    // The account holds the manual: Tiadeche.
    tiadecheManual: 45,
} as const;
export const TBWT_COMPLETE = 100;
export function tbwtJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return TBWT_COMPLETE;
    if (/I must speak with Timfraku/i.test(text)) return 4;
    if (/I need to convince them to return to the village/i.test(text)) {
        // Lubufu alone can be met: the potion step serves him on its walk north (quest-tbwt.ts until 'lubufu'). The script
        // goes on with a half-done Lubufu at tbwtLubufuStage.
        if (!/\b(?:Tiadeche|Tinsay|Tamayu):/i.test(text)) return 3;
        const tamayuDone = /Tamayu has slain the Shaikahan/i.test(text);
        const manualAsked = /retrieve crafting instructions for Tiadeche/i.test(text);
        const manualHeld = /retrieved crafting instructions for Tiadeche/i.test(text);
        if (!tamayuDone || !(manualAsked || manualHeld)) return tbwtMidStage(text, tamayuDone);
        if (manualHeld) return TBWT_LATE.tiadecheManual;
        if (/I have given him a burnt Jogre bones marinated in/i.test(text)) return TBWT_LATE.tinsayManual;
        if (/I have given him a seaweed in monkey skin sandwich/i.test(text)) return TBWT_LATE.tinsayBones;
        if (/I have given him sliced banana in Karamja rum/i.test(text)) return TBWT_LATE.tinsaySandwich;
        return /He requires banana in Karamja rum/i.test(text) ? TBWT_LATE.tinsayRum : TBWT_LATE.tinsayIntro;
    }
    if (/To start this quest I must deliver the news to Timfraku|I can start this quest by speaking to Timfraku/i.test(text)) return 0;
    return undefined;
}

/**
 * %tbwt_lubufu as the journal tells it (quest_tbwt.constant): 0 not met or met without a line, 2 asked about him, 4 help
 * offered, 5 wants his 20 karambwanji, 25 has them, 29 asks for an apprentice, 30 has one.
 * Benches: extra:tbwt-lubufu-met, extra:tbwt-lubufu-half, extra:tbwt-lubufu-asked, extra:tbwt-lubufu-lost.
 */
export function tbwtLubufuStage(body: string): number | undefined {
    const text = journalText(body);
    if (!/I need to convince them to return to the village/i.test(text)) return undefined;
    return /I have accepted Lubufu's offer/i.test(text) ? 30
        : /Lubufu has offered to train me/i.test(text) ? 29
        : /I have given Lubufu 20 Karambwanji/i.test(text) ? 25
        : /I need to give Lubufu 20 Karambwanji/i.test(text) ? 5
        : /I have offered to help collect bait/i.test(text) ? 4
        : /\bLubufu:/i.test(text) ? 2 : 0;
}

function tbwtMidStage(text: string, tamayuDone: boolean): number {
    // The script does Lubufu in one go and Tinsay last, so a half-done Lubufu or a met Tinsay has no entry.
    if (/\bTinsay:/i.test(text) || (/\bLubufu:/i.test(text) && !/I have accepted Lubufu's offer/i.test(text))) return -1;
    if (tamayuDone) {
        if (/He has successfully caught a Karambwan/i.test(text)) return TBWT_MID.tiadecheTalk;
        return /once he has caught a Karambwan/i.test(text) ? TBWT_MID.tiadecheVessel : TBWT_MID.tiadeche;
    }
    if (/\bTiadeche:/i.test(text)) return -1;
    // Before the watched hunt nothing is handed over: the vow talk runs again, and the pack tells what else is done.
    if (/stronger and Karambwan poisoned spear/i.test(text)) return TBWT_MID.tamayuArmed;
    return /difficulty in the hunt/i.test(text) ? TBWT_MID.tamayuHunt : 3;
}

const isTbwtMid = (stage: number): boolean => stage >= TBWT_MID.tamayuHunt && stage <= TBWT_MID.tiadecheTalk;

export function tbwtFrom(stage: number): number | undefined {
    return stage === 0 || stage === 3 || stage === 4 || isTbwtMid(stage) || (stage >= TBWT_LATE.tinsayIntro && stage <= TBWT_LATE.tiadecheManual) ? stage : undefined;
}

const TBWT_STAGE4_SPENT = [233, 3032, 303, 401, 554, 556, 558];
// The preset kit that the late steps no longer use: all of it but the glory (1712, the teleport to Karamja before
// Timfraku) and, before Tinsay takes the rum, the sliced banana (3162) that a lost rum is made again from.
const TBWT_LATE_SPENT = [3142, 233, 1239, 3032, 303, 3125, 401, 3159, 554, 561, 556, 558];

const TBWT_KP_SPEARS = [3171, 3172, 3173, 3174, 3175, 3176];

/**
 * What a stop from Tamayu's hunt on has lost of the items that the steps before made. The server gives each one again: the
 * jogres drop bones, the monkeys a corpse that Tamayu skins once his part is done (tbwt_tamayu.rs2 opnpcu), and Lubufu hands
 * his apprentice another vessel (tbwt_lubufu.rs2 tbwt_lubufu_recover_karambwan_vessel). `loaded` is the vessel for Tiadeche and
 * `vessel` the one for Tinsay, who writes a lost manual again for another vessel (tbwt_tinsay.rs2 opnpcu).
 * Benches: extra:tbwt-lost-tamayu, extra:tbwt-lost-tinsay, extra:tbwt-lost-manual, extra:tbwt-lost-spear, and for the talks
 * that a stop cuts short extra:tbwt-lost-vow, extra:tbwt-lost-thinking. A stop before the sandwich was made again:
 * extra:tbwt-lost-corpse, extra:tbwt-lost-skin.
 */
export function tbwtLost(stage: number, held: (id: number) => number): { corpse: boolean; bones: boolean; loaded: boolean; vessel: boolean } {
    const none = (...ids: readonly number[]) => ids.every((id) => held(id) === 0);
    if (stage < TBWT_MID.tamayuHunt || stage > TBWT_LATE.tiadecheManual) return { corpse: false, bones: false, loaded: false, vessel: false };
    return {
        corpse: stage <= TBWT_LATE.tinsaySandwich && none(3168, 3166, 3167),
        bones: stage <= TBWT_LATE.tinsayBones && none(3130, 3128),
        loaded: stage <= TBWT_MID.tiadecheVessel && none(3159),
        vessel: none(3157) && (stage <= TBWT_LATE.tinsayManual || none(3161)),
    };
}

/** The kit items that make a lost item again: the seaweed and the strike runes, the pestle for the paste, the net for the bait. */
function tbwtLostKit(stage: number, held: (id: number) => number): readonly number[] {
    const lost = tbwtLost(stage, held);
    return [...(lost.corpse ? [554, 561, 556, 558] : []), ...(stage <= TBWT_LATE.tinsaySandwich && held(3168) === 0 ? [401] : []),
        ...(lost.bones ? [3125, 233] : []), ...(lost.bones || lost.loaded ? [303] : [])];
}

/** Tamayu waits for the poisoned spear and it is gone: the kit is that of stage 3. The potion row makes a lost potion again. */
const tbwtSpearLost = (stage: number, held: (id: number) => number): boolean =>
    stage === TBWT_MID.tamayuHunt && !TBWT_KP_SPEARS.some((id) => held(id) > 0);

export function tbwtSpent(stage: number, held: (id: number) => number = () => 0): readonly number[] {
    if (tbwtSpearLost(stage, held)) return [3032, ...tbwtSpent(3, held)];
    const remake = tbwtLostKit(stage, held);
    if (isTbwtMid(stage)) {
        return [3142, 233, 1239, 3032, 303, 3125, 554, 561, 556, 558,
            ...(held(3168) > 0 ? [401] : []), ...(stage === TBWT_MID.tiadecheTalk ? [3159] : [])].filter((id) => !remake.includes(id));
    }
    // The village fire turns the raw karambwan and the spear into a poisoned spear, and pastes the jogre bones.
    if (stage === 3) {
        return [...(TBWT_KP_SPEARS.some(id => held(id) > 0) ? [3142, 1239] : []),
            ...(held(3128) + held(3130) > 0 ? [3125, 233, 303, 561] : [])];
    }
    if (stage >= TBWT_LATE.tinsayIntro) return [...TBWT_LATE_SPENT, ...(stage <= TBWT_LATE.tinsayRum ? [] : [3162])].filter((id) => !remake.includes(id));
    return stage >= 4 ? TBWT_STAGE4_SPENT : [];
}

// The tools that the sweep takes for a late step, or undefined before the late steps (the jogre and hobgoblin kit of
// the full run). Only the steps before Tinsay takes the rum can need one: the knife (946) that slices a banana for a banana rum that the customs
// officer took (live HaggisIron plan-66: "The customs officer confiscates your rum." on the boat from Karamja).
export function tbwtLateTools(from: number, held: (id: number) => number): readonly number[] | undefined {
    if (from < TBWT_MID.tamayuHunt || tbwtSpearLost(from, held)) return undefined;
    return from <= TBWT_LATE.tinsayRum && held(3164) === 0 && held(3162) === 0 ? [946] : [];
}

// The quest items that the late steps give, from the bank when the pack does not hold them: banana rum (3164), the
// seaweed sandwich (3168), the marinated bones (3130) or the pasted bones (3128) that the village fire marinates, the
// karambwan vessel (3157) that Tinsay trades for the manual (3161).
export function tbwtHeld(stage: number, held: (id: number) => number = () => 0): readonly number[] {
    if (tbwtSpearLost(stage, held)) return [3032, ...tbwtHeld(3, held)];
    switch (stage) {
        // Lubufu's part done early: the raw karambwan, the loaded and the empty vessel, the karambwanji for the paste.
        // An early part that ran out of bait leaves two empty vessels: Tiadeche and Tinsay each take one.
        // The rest is what the village fire makes of the kit, and the monkey corpse.
        // The 20 that Lubufu has not taken yet leave no room for the kit: the bank keeps them, and the script catches more.
        case 3: return [3142, 3159, 3157, 3157, ...(held(3150) > 5 ? [] : [3150]), 3130, 3128, 3127, 3164, 3166, ...TBWT_KP_SPEARS];
        case TBWT_MID.tamayuHunt:
        case TBWT_MID.tamayuArmed: return [3032, 3166, 3164, 3130, 3128, 3127, 3157, ...TBWT_KP_SPEARS];
        case TBWT_MID.tiadeche:
        case TBWT_MID.tiadecheVessel:
        case TBWT_MID.tiadecheTalk: return [3166, 3167, 3168, 3164, 3130, 3128, 3127, 3157];
        case TBWT_LATE.tinsayIntro:
        case TBWT_LATE.tinsayRum: return [3164, 3168, 3166, 3167, 3130, 3128, 3127, 3157];
        case TBWT_LATE.tinsaySandwich: return [3168, 3166, 3167, 3130, 3128, 3127, 3157];
        case TBWT_LATE.tinsayBones: return [3130, 3128, 3127, 3157];
        case TBWT_LATE.tinsayManual: return [3157];
        case TBWT_LATE.tiadecheManual: return held(3161) > 0 ? [3161] : [3161, 3157];
        default: return [];
    }
}

// Zambo sells three bottles at base 30, delta 2% per missing bottle (karamja.npc, boozeshop).
// Customs takes rum on the way out, so keep the last bottle's price beyond both fares.
export const TBWT_PENINSULA_COINS = 2 * 30 + Math.ceil(30 * 1.04);
// At stage 3 the script gets the jogre bones on Karamja, then a non-bronze spear from the Crafting Guild peninsula
// hobgoblins when it can afford the trip, then sails back. Held jogre bones, no spear and the coins: the
// resume starts at the hobgoblins, not at Timfraku and back across the sea.
export const TBWT_HOBGOBLINS = { x: 2908, z: 3290, level: 0 } as const;
const TBWT_SPEARS = [1239, 1241, 1243, 1245, 1247, 3171, 3172, 3173, 3174, 3175, 3176];
// Lubufu done early (an empty vessel held): the script goes to Musa Point first, for the banana and Zambo's rum.
export const TBWT_BANANA = { x: 2918, z: 3161, level: 0 } as const;
export function tbwtStart(stage: number, held: (id: number) => number): typeof TBWT_HOBGOBLINS | typeof TBWT_BANANA | undefined {
    if (tbwtSpearLost(stage, held)) return tbwtStart(3, held);
    if (stage === 3 && held(3157) > 0 && held(3164) === 0) return TBWT_BANANA;
    if (stage !== 3 || held(3125) + held(3127) < 1 || held(995) < TBWT_PENINSULA_COINS) return undefined;
    return TBWT_SPEARS.some(id => held(id) > 0) ? undefined : TBWT_HOBGOBLINS;
}

/** Karamja and Cairn Isle, without the box of trip.ts inShiloVillage: the village has a bank, and its way out is the cart. */
function karamjaOutsideShilo(here: { x: number; z: number; level: number }): boolean {
    const shilo = here.x >= 2818 && here.x <= 2866 && here.z >= 2948 && here.z <= 3002;
    return here.level === 0 && here.x >= 2740 && here.x <= 2960 && here.z >= 2890 && here.z <= 3240 && !shilo;
}

/**
 * From the village fire on the quest stays on Karamja and Cairn Isle, with no bank outside Shilo Village. With the quest
 * items in the pack the run goes on where it stands; any other start takes the bank pass. From Tinsay on the isle no
 * walk leads to the start tile: the way back is his climbing rocks.
 */
export function tbwtInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const has = (...ids: readonly number[]) => ids.some(id => held(id) > 0);
    if (!karamjaOutsideShilo(here) || tbwtSpearLost(stage, held)) return undefined;
    if (stage === TBWT_LATE.tiadecheManual) return has(3161) ? stage : undefined;
    const late = stage >= TBWT_LATE.tinsayIntro && stage < TBWT_LATE.tiadecheManual;
    // Tinsay takes the rum, the sandwich and the bones one after the other, then the vessel.
    const rum = stage >= TBWT_LATE.tinsaySandwich || has(3164);
    const sandwich = stage >= TBWT_LATE.tinsayBones || has(3168) || (!late && has(3166, 3167) && has(401));
    const bones = stage >= TBWT_LATE.tinsayManual || has(3130) || (!late && has(3128));
    if (!rum || !bones || !has(3157)) return undefined;
    if (stage === 3) {
        const monkey = has(3166) || (has(558) && has(556));
        return has(...TBWT_KP_SPEARS) && has(3032) && has(401) && has(3159) && monkey ? 3 : undefined;
    }
    if (!sandwich || !(late || isTbwtMid(stage))) return undefined;
    return late || stage === TBWT_MID.tiadecheTalk || has(3159) ? stage : undefined;
}

// Jungle Potion: %junglepotion (varp 175), quests/quest_junglepotion/configs/quest_junglepotion.constant. An odd stage
// picks a herb and the next even stage gives it to Trufitus; 11 has all five given, and quest.constant completes it at 12.
// junglepotion_journal.rs2 says "I need to give" only with the clean herb in the pack. An unidentified herb at its stage
// reads as the odd stage (at 2 as the two start lines alone): the script looks in the pack before it picks.
const JUNGLE_HERBS: readonly { readonly name: string; readonly unid: number; readonly clean: number }[] = [
    { name: 'Snake ?Weed', unid: 1525, clean: 1526 }, { name: 'Ardrigal', unid: 1527, clean: 1528 }, { name: 'Sito Foil', unid: 1529, clean: 1530 },
    { name: 'Volencia Moss', unid: 1531, clean: 1532 }, { name: 'Rogues? Purse', unid: 1533, clean: 1534 },
];
export function junglepotionJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 12;
    if (/I should speak to Trufitus\./i.test(text)) return 11;
    for (const [i, { name }] of JUNGLE_HERBS.entries()) {
        if (new RegExp(`I need to give the ${name} to Trufitus`, 'i').test(text)) return 2 * i + 2;
        if (new RegExp(`I need to pick some fresh ${name} for Trufitus`, 'i').test(text)) return 2 * i + 1;
    }
    if (/he's asked me to help him by collecting herbs/i.test(text)) return 1;
    return /I can start this quest by speaking to Trufitus Shakaya/i.test(text) ? 0 : undefined;
}
export function junglepotionHeld(stage: number): readonly number[] {
    const herb = JUNGLE_HERBS[Math.ceil(stage / 2) - 1];
    return herb ? [herb.unid, herb.clean] : [];
}
/** The quest takes no kit: the herbs grow on Karamja, and the last one in the jogre cave (quest-junglepotion.ts). */
export function junglepotionInPlace(stage: number, here: { x: number; z: number; level: number }): number | undefined {
    const jogreCave = here.level === 0 && here.x >= 2816 && here.x <= 2879 && here.z >= 9472 && here.z <= 9535;
    return karamjaOutsideShilo(here) || jogreCave ? stage : undefined;
}

// Shilo Village: ten times %zombiequeen (varp 116, quests/quest_zombiequeen/configs/quest_zombiequeen.constant), and what
// zombiequeen_journal.rs2 tells beside it. quest-zombiequeen.ts takes the number as its FROM value and finds the rest from
// the tile and the pack.
export const SHILO_STAGE = {
    started: 10, searchedMound: 30, dugMound: 40, litMound: 50, ropedMound: 60,
    // Below the fissure, or later with Bervirius' dolmen not yet searched: plus 1 with the tattered scroll read, plus 2 with
    // the crumpled one.
    cave: 70,
    dolmen: 90, doorFound: 91,
    // The hillside doors open without the key. The beads gate and the bones in the tomb door show on the way.
    tombOpen: 100,
    tombDoor: 120, remains: 140, complete: 150,
} as const;
export function shiloJournalStage(body: string): number | undefined {
    const text = journalText(body), S = SHILO_STAGE;
    // The page keeps the earlier lines struck through, so the latest stage comes first.
    if (/QUEST COMPLETE!/i.test(text)) return S.complete;
    if (/I have Rashiliyia's remains\. I need to find a way/i.test(text)) return S.remains;
    if (/I need to find Rashiliya's remains so that I can put her spirit to rest/i.test(text)) return S.tombDoor;
    if (/better search it thoroughly and see if I can find her remains/i.test(text)) return S.tombOpen;
    if (/I'll probably need to find a suitable key to get in/i.test(text)) return S.doorFound;
    if (/I need to look for Rashiliyia's final resting place/i.test(text)) return S.dolmen;
    if (/if I could identify the cavern it would help/i.test(text)) {
        return S.cave + Number(/I've read the tattered scroll/i.test(text)) + 2 * Number(/I read the crumpled scroll/i.test(text));
    }
    if (/perhaps this rope down this fissure/i.test(text)) return S.ropedMound;
    if (/perhaps this fissure could be the way in/i.test(text)) return S.litMound;
    if (/I hit granite and discovered a dark fissure/i.test(text)) return S.dugMound;
    if (/I've found a mound of earth in the jungle/i.test(text)) return S.searchedMound;
    if (/I need to find the location of 'Ah Za Rhoon'/i.test(text)) return S.started;
    return /I can start this quest by speaking to Mosol Rei/i.test(text) ? 0 : undefined;
}

export type ShiloPlace = 'ahzarhoon' | 'bervirius' | 'rashiliyia';
/** The cave below the fissure and the two tombs (maps m45_145, m45_146, m43_146, m45_148). */
export function shiloPlace(here: { x: number; z: number; level: number }): ShiloPlace | undefined {
    const within = (x: number, z: number, x1: number, z1: number) => here.level === 0 && here.x >= x && here.x <= x1 && here.z >= z && here.z <= z1;
    if (within(2880, 9280, 2943, 9407)) return 'ahzarhoon';
    if (within(2752, 9344, 2815, 9407)) return 'bervirius';
    return within(2880, 9472, 2943, 9535) ? 'rashiliyia' : undefined;
}

const SHILO_LIGHTS = [33, 32, 594] as const;
const SHILO_ITEM = {
    spade: 952, candle: 33, rope: 954, chisel: 1755, wire: 1794, bones: 526, tattered: 607, crumpled: 608, zadimus: 610,
    shard: 604, key: 605, pommel: 623, ivoryBeads: 618, beads: 616, corpse: 609,
} as const;

// One dig with the spade opens the fissure (quest_zombiequeen.rs2:420-448), which takes the candle and the rope (:450-488).
// The ivory beads take the wire (:1268-1286) and the tomb door the 3 bones (:1404-1453). The chisel makes the ivory beads and
// the key (:1251-1266, 1288-1305).
export function shiloSpent(stage: number, held: (id: number) => number = () => 0): readonly number[] {
    const S = SHILO_STAGE, I = SHILO_ITEM;
    const beads = stage >= S.remains || held(I.beads) > 0;
    const key = stage >= S.tombOpen || held(I.key) > 0;
    return [
        ...(stage >= S.dugMound ? [I.spade] : []), ...(stage >= S.litMound ? SHILO_LIGHTS : []), ...(stage >= S.ropedMound ? [I.rope] : []),
        ...(beads ? [I.wire] : []), ...(beads && key ? [I.chisel] : []), ...(stage >= S.tombDoor ? [I.bones] : []),
    ];
}

export function shiloHeld(stage: number): readonly number[] {
    const S = SHILO_STAGE, I = SHILO_ITEM;
    if (stage < S.cave) return [];
    if (stage >= S.remains) return [I.key, I.corpse];
    // The journal names the remains only while the pack holds them (zombiequeen_journal.rs2:216-223), and the dolmen gives
    // nothing while the bank holds them (quest_zombiequeen.rs2:1516-1522).
    if (stage >= S.tombDoor) return [I.key, I.beads, I.corpse];
    if (stage >= S.tombOpen) return [I.key, I.beads];
    return [I.tattered, I.crumpled, I.zadimus, I.shard, I.key, I.pommel, I.ivoryBeads, I.beads];
}

/**
 * No walk leaves the cave or the tombs, so the script goes on there with any pack. On Karamja it goes on when the pack
 * holds what the rest of the quest takes: the bank pass costs the boat both ways. The gallows and the dolmen give the
 * remains and the pommel again only to a player who owns none, so a missing one can lie in the bank.
 */
export function shiloInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (shiloPlace(here)) return stage;
    if (!karamjaOutsideShilo(here)) return undefined;
    const S = SHILO_STAGE, I = SHILO_ITEM;
    const has = (id: number) => held(id) > 0;
    if (stage >= S.remains) return has(I.corpse) ? stage : undefined;
    const mound = (stage >= S.dugMound || has(I.spade)) && (stage >= S.litMound || SHILO_LIGHTS.some(has)) && (stage >= S.ropedMound || has(I.rope));
    const pommel = stage < S.dolmen || has(I.pommel);
    const beads = has(I.beads) || (stage < S.tombOpen && has(I.wire) && (has(I.ivoryBeads) || (pommel && has(I.chisel))));
    const shard = stage < S.dolmen || has(I.zadimus) || has(I.shard);
    const key = stage >= S.tombOpen || has(I.key) || (shard && has(I.chisel));
    const bones = stage >= S.tombDoor || held(I.bones) >= 3;
    return mound && beads && key && bones ? stage : undefined;
}

// Horror from the Deep: %horrorquest (varp 351 bits 0-10), horror_journal.rs2:1-70. The client gets no varp 351. The
// journal splits stage 1: HORROR_GOT_KEY when Gunnjorn gave the key, and HORROR_BRIDGE when the line of the bridge is struck,
// because both halves stand (practice: extra:sweep-horror-bridge-banked with one half standing,
// extra:sweep-horror-bridge-stands with both). The line split puts a colour tag after its @str@ (hauntedHeldPart).
const HORROR_GOT_KEY = 1.25, HORROR_BRIDGE = 1.5;
export function horrorJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 10;
    if (/I must defeat these sea monsters to save him!/i.test(text)) return 5;
    if (/I must search this place and find out what has happened/i.test(text)) return 4;
    if (/Now I need to find some way of fixing the lighthouse lamp/i.test(text)) return 2;
    if (/Larrissa is very worried about her boyfriend Jossik/i.test(text)) {
        if (/@str@(?:@[a-z]{3}@)*I need to repair the bridge/i.test(body)) return HORROR_BRIDGE;
        return /use the key I got from Gunnjorn/i.test(text) ? HORROR_GOT_KEY : 1;
    }
    if (/I can start this quest by speaking to Larrissa/i.test(text)) return 0;
    return undefined;
}

// The index of the part in quest-horror.ts STAGES: 1 has the talk with Larrissa behind it.
export function horrorFrom(stage: number): number | undefined {
    if (stage === 5) return 5;
    if (stage === 4) return 3;
    if (stage === 2 || stage === 3) return 2;
    if (stage >= 1 && stage < 2) return 1;
    return undefined;
}

const HORROR_KEY = 3848, HORROR_PLANK = 960, HORROR_NAILS = 1539;
/** A plank goes only on the bridge, after the key: with the key held, one plank means that one half stands. No plank means a lost kit. */
const horrorHalf = (count?: (id: number) => number): boolean => !!count && count(HORROR_KEY) > 0 && count(HORROR_PLANK) === 1;
export function horrorSpent(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 5) return [960, 1539, 2347, 1939, 1775, 590, 1205, 882];
    if (stage >= 4) return [960, 1539, 2347, 1939, 1775, 590];
    if (stage >= HORROR_BRIDGE) return [HORROR_PLANK, HORROR_NAILS, 2347];
    return stage >= 1 && horrorHalf(count) ? [HORROR_PLANK, HORROR_NAILS] : [];
}
/** Gunnjorn's key, and the plank and the nails of the half that is left. A key that the pack misses can be in the bank, and then Gunnjorn gives no second one (gunnjorn.rs2:4). */
export function horrorHeld(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage < 1 || stage >= 2 || !count || (stage < HORROR_GOT_KEY && count(HORROR_KEY) === 0)) return [];
    return [HORROR_KEY, ...(stage < HORROR_BRIDGE && horrorHalf(count) ? [HORROR_PLANK, HORROR_NAILS, HORROR_NAILS, HORROR_NAILS, HORROR_NAILS] : [])];
}
/** Without the key the quest goes on with Gunnjorn, in the Barbarian Outpost. Undefined: the preset start beside the lighthouse. */
export function horrorStart(stage: number, held: (id: number) => number, here?: { x: number; z: number; level: number }): { x: number; z: number; level: number } | undefined {
    if (stage < 1 || stage >= 2 || held(HORROR_KEY) > 0) return undefined;
    return here && barbarianOutpost(here) ? here : OUTPOST_WEST;
}

export function vikingJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 10;
    if (/I have\s+seven votes!/i.test(text)) return 9;
    if (
        /I have\s+six votes so far/i.test(text)
        && /I now have the Seer's vote at the council/i.test(text)
        && /I need to fight Koschei to the death/i.test(text)
    ) {
        return 8;
    }
    // The middle stages of quest-viking.ts STAGES (draugen 4, manni 5, olaf 6, peer 7), one won trial each, in the
    // script's order: Hunter (Sigli), Reveller (Manni), Bard (Olaf), Seer (Peer). viking_journal.rs2 prints the vote
    // count and one line for each won or open trial. East2 also has two votes; only the Draugen stage holds the
    // enchanted lyre.
    const won = (who: string) => new RegExp(`I now have the ${who}'s vote at the council`, 'i').test(text);
    if (/I have\s+five votes so far/i.test(text) && won('Bard')) return 7;
    if (/I have\s+four votes so far/i.test(text) && won('Reveller')) return 6;
    // Sigli's trial is won when its open line (the Draugen) is gone. The bot wins it on the way back of the trade chain
    // (chain, 2), so the vote also comes with the Merchant's trial open, or before the lyre is enchanted (east2, 3).
    const lyreOpen = /get some Golden Wool from a local troll/i.test(text) && !/Now I have an enchanted Lyre/i.test(text);
    if (/I have\s+three votes so far/i.test(text) && !/a creature called the Draugen/i.test(text)) return lyreOpen && won('Merchant') ? 3 : 5;
    if (
        /I have\s+two votes so far/i.test(text) && won('Navigator') && won('Merchant')
        && /track and defeat a creature called the Draugen/i.test(text) && /Now I have an enchanted Lyre/i.test(text)
    ) {
        return 4;
    }
    // Before the Draugen, the stage is the quest-viking.ts STAGES block to go on in; the script reads the journal again
    // and skips the trials done (vikingTrials). The bot's order: the Navigator's vote (start, 0), the Bard's and the
    // Warrior's trials started (olaf1, 1), the Merchant's chain (chain, 2), its vote (east2, 3).
    const navigator = won('Navigator'), merchant = won('Merchant');
    const merchantOpen = /The Merchant will vote for me if I can pass his trial/i.test(text);
    if (/I don't have any votes yet/i.test(text)) return 0;
    if (/I have\s+one vote so far/i.test(text) && navigator) return merchantOpen ? 2 : 1;
    if (/I have\s+two votes so far/i.test(text) && navigator && merchant) return 3;
    if (/I have\s+two votes so far/i.test(text) && navigator && /I now have the Hunter's vote at the council/i.test(text) && merchantOpen) return 2;
    return undefined;
}

export const VIKING_ALL_PRESET_ITEMS = [995, 1917, 590, 1359, 946, 1965, 1942, 1957, 383, 385] as const;
// The preset items that the stages before the Draugen use up: coins, beer, cabbage, potato, onion and raw shark.
const VIKING_EAST_SPENT = [995, 1917, 1965, 1942, 1957, 383] as const;
// The quest items of each middle stage (packages/practice/src/presets-long.ts quest_viking_<stage>): hunters'
// talisman 3697, enchanted lyre 3690, low alcohol keg 3712, strange object 3713 (lit 3714), the Reveller's keg of beer 3711. From 7 on Peer banks the whole pack.
// Before the Draugen: every quest item of the stages before it, which the sweep fetches from the bank when banked
// (both talismans, lyre parts, rock, fleece, wool, keg, cracker and the trade chain items 3698-3710).
const VIKING_EARLY_HELD = [3697, 3696, 3688, 3689, 3690, 3692, 3693, 3694, 3695, 3712, 3713, 3698, 3699, 3700, 3701, 3702, 3703, 3704, 3705, 3706, 3707, 3708, 3709, 3710] as const;
const VIKING_HELD: Readonly<Record<number, readonly number[]>> = {
    0: VIKING_EARLY_HELD, 1: VIKING_EARLY_HELD, 2: VIKING_EARLY_HELD, 3: VIKING_EARLY_HELD,
    4: [3697, 3690, 3712, 3713], 5: [3690, 3712, 3713, 3711, 3714], 6: [3690],
};
// The start tile of each middle stage: the preset's, and at 7 Peer's door. The preset stands behind the stage door of the
// longhall, where no walk leads.
const VIKING_START: Readonly<Record<number, { x: number; z: number; level: number }>> = {
    4: { x: 2626, z: 3600, level: 0 }, 5: { x: 2660, z: 3655, level: 0 }, 6: { x: 2664, z: 3674, level: 0 }, 7: { x: 2634, z: 3668, level: 0 },
};

export function vikingFrom(stage: number): number | undefined {
    return stage >= 0 && stage <= 9 ? stage : undefined;
}
/** What a death took of the goods of east2 that a later trial needs: the lyre for the Bard (up to 6), the keg and the
 * strange object for the Reveller (up to 5). The script makes them again before that trial. With his keg of beer in hand the
 * strange object is in the pipe, and the low-alcohol beer is still in its keg or in his. */
export const vikingLost = (stage: number, count: (id: number) => number): { lyre: boolean; keg: boolean; cracker: boolean } => {
    const beer = stage === 5 && count(3711) > 0;
    return { lyre: stage <= 6 && count(3690) === 0, keg: stage <= 5 && !beer && count(3712) === 0, cracker: stage <= 5 && !beer && count(3713) + count(3714) === 0 };
};
/** The server sends neither the strange object in the pipe nor the swapped keg (%viking_bits has no transmit). A run at the
 * Reveller with his keg of beer, or with the low-alcohol keg and no strange object, tries the drink first.
 * Benches: extra:sweep-viking-reveller-pipe, extra:sweep-viking-reveller-keg, extra:sweep-viking-reveller-swapped,
 * extra:sweep-viking-reveller-caught. The stops at Peer: extra:sweep-viking-peer-door, extra:sweep-viking-peer-herring. */
export const vikingDrinksNext = (stage: number, count: (id: number) => number): boolean =>
    stage === 5 && (count(3711) > 0 || (count(3712) > 0 && count(3713) + count(3714) === 0));
/** The coins for another low-alcohol keg (250) and for the workman's beer. A lost lyre brings the coins of the start kit. */
export const vikingExtra = (stage: number, count: (id: number) => number = () => 1): readonly { id: number; count: number }[] => {
    if (stage !== 4 && stage !== 5) return [];
    const lost = vikingLost(stage, count);
    return !lost.lyre && (lost.keg || count(3713) + count(3714) === 0) ? [{ id: 995, count: 300 }] : [];
};
export function vikingSpent(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 8) return VIKING_ALL_PRESET_ITEMS;
    if (stage < 4) return [];
    // Peer banks the pack: the tools of the trials before him stay in the bank.
    if (stage === 7) return [...VIKING_EAST_SPENT, 590, 1359, 946];
    const lost = count && vikingLost(stage, count);
    if (lost?.lyre) return [];
    return lost?.keg || lost?.cracker ? VIKING_EAST_SPENT.filter((id) => id !== 1917) : VIKING_EAST_SPENT;
}
export const vikingHeld = (stage: number): readonly number[] => VIKING_HELD[stage] ?? [];
export const vikingStart = (stage: number) => VIKING_START[stage];
/**
 * The room of Peer's house that holds the tile (viking_peer.rs2, map square m41_57): two rooms on the ground floor and
 * the puzzle floor above them. The trial doors are the only ways out, and the walker does not use them.
 */
export function vikingSeerHouse(here: { x: number; z: number; level: number } | undefined): 'west' | 'east' | 'up' | undefined {
    if (!here || here.x < 2629 || here.x > 2638 || here.z < 3659 || here.z > 3666) return undefined;
    if (here.level === 2) return 'up';
    return here.level === 0 ? (here.x <= 2633 ? 'west' : 'east') : undefined;
}

// Plague City: %elenaquest (varp 165), quests/quest_elena/configs/quest_elena.constant and quest.constant:23 (complete
// 29). The active lines of elena_journal.rs2, from the highest stage down. Some stages share their lines: 3-6 (water on
// the mud patch), 20-21 (the book for Ted) and 24-25 (the plague house mourner, the clerk). Each group returns its lowest
// stage, and quest-elena.ts goes on from there: the bucket loop ends at the soft soil, the Rehnison door opens from 21,
// and the clerk at 25 ends the clerk part.
export function elenaJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 29;
    if (/I should go and talk to Edmond again/i.test(text)) return 28;
    if (/I need to get into the Plague House and find Elena/i.test(text)) return 27;
    if (/I need to bring Bravek the Hangover Cure/i.test(text)) return 26;
    if (/I need clearance from either the Head Mourner/i.test(text)) return 24;
    if (/I need to get access to the Plague House/i.test(text)) return 23;
    if (/daughter Milli may have seen Elena/i.test(text)) return 22;
    if (/I've spoken to Jethick, he thinks Elena was staying/i.test(text)) return 20;
    if (/look out for an old family friend named Jethick/i.test(text)) return 10;
    if (/I've tied a rope to the sewer grill/i.test(text)) return 9;
    if (/I need to find a way out of the sewers/i.test(text)) return 8;
    if (/Now I need to dig a tunnel into West Ardougne/i.test(text)) return 7;
    if (/I need to use Water to soften the ground/i.test(text)) return 3;
    if (/I need to talk to Edmond about getting into West Ardougne/i.test(text)) return 2;
    if (/I need to get some Dwellberries for Alrena/i.test(text)) return 1;
    if (/I can start this quest by speaking to Edmond/i.test(text)) return 0;
    return undefined;
}

const ELENA_STAGES = new Set([0, 1, 2, 3, 7, 8, 9, 10, 20, 22, 23, 24, 26, 27, 28]);
// The EL_FROM value of quest-elena.ts: the stage itself, for each stage that the journal names.
export function elenaFrom(stage: number): number | undefined {
    return ELENA_STAGES.has(stage) ? stage : undefined;
}

const ELENA_BERRIES = 2126, ELENA_WATER = 1929, ELENA_ROPE = 954, ELENA_DUST = 1975, ELENA_MILK = 1927, ELENA_SNAPE = 231;
const ELENA_CHOC = 1977, ELENA_CURE = 1504, ELENA_MASK = 1506, ELENA_PICTURE = 1510, ELENA_BOOK = 1509, ELENA_WARRANT = 1503;

// Alrena takes the dwellberries at 1 -> 2 (alrena.rs2), the mud patch the four buckets of water by 7 (mud_patch.rs2:38-41),
// the grill the rope at 8 -> 9 (sewerpipe.rs2:24-34). quest-elena.ts mixes the hangover cure right after stage 24, but
// the cure ingredients stay in the pack until Bravek takes the cure (26 -> 27): a run that lost them before the mix
// buys new ones; held withdraws any that the bank still has.
export function elenaSpent(stage: number): readonly number[] {
    const out: number[] = [];
    if (stage >= 2) out.push(ELENA_BERRIES);
    if (stage >= 7) out.push(ELENA_WATER);
    if (stage >= 9) out.push(ELENA_ROPE);
    if (stage >= 27) out.push(ELENA_DUST, ELENA_MILK, ELENA_SNAPE);
    return out;
}

// The gas mask (stage 2) goes through the pipe until Elena is free; Jethick needs the picture at 10; Ted takes the book
// at 20 -> 21 (doors.rs2:105-115); Bravek takes the cure at 26 -> 27 and gives the warrant (bravek.rs2).
export function elenaHeld(stage: number): readonly number[] {
    if (stage === 1) return [ELENA_PICTURE];
    if (stage >= 2 && stage <= 10) return [ELENA_MASK, ELENA_PICTURE];
    if (stage === 20) return [ELENA_MASK, ELENA_BOOK];
    if (stage === 22 || stage === 23) return [ELENA_MASK];
    if (stage === 24 || stage === 26) return [ELENA_MASK, ELENA_CURE, ELENA_CHOC, ELENA_DUST, ELENA_MILK, ELENA_SNAPE];
    if (stage === 27) return [ELENA_MASK, ELENA_WARRANT];
    return [];
}

// A run in the sewer or in West Ardougne goes on there: nobody has a way over the wall before Biohazard, so the bank pass
// ends at the manhole. The pack must hold what the stages up to the plague house take.
export function elenaInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const place = elenaPlace(here);
    if (!place || stage < 8 || elenaFrom(stage) === undefined) return undefined;
    if (stage === 28) return stage;
    if (stage === 27) return held(ELENA_WARRANT) > 0 && (place !== 'sewer' || held(ELENA_MASK) > 0) ? stage : undefined;
    const cure = held(ELENA_CURE) > 0 || (held(ELENA_SNAPE) > 0 && (held(ELENA_CHOC) > 0 || (held(ELENA_DUST) > 0 && held(ELENA_MILK) > 0)));
    const kit = cure && (stage > 10 || held(ELENA_PICTURE) > 0) && (stage !== 8 || held(ELENA_ROPE) > 0);
    return kit && (place !== 'sewer' || held(ELENA_MASK) > 0) ? stage : undefined;
}

// Biohazard: %biohazard (varp 68), quests/quest_biohazard/configs/quest_biohazard.constant and quest.constant:6 (complete
// 16). Each stage of biohazard_journal.rs2 has a line of its own; from the highest stage down.
export function biohazardJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 16;
    if (/I need to confront the King of East Ardougne/i.test(text)) return 15;
    if (/Guidor's findings were very interesting/i.test(text)) return 14;
    if (/I must smuggle the items to Guidor/i.test(text)) return 12;
    if (/Elena's asked me to take the following items to Guidor/i.test(text)) return 10;
    if (/I managed to find Elena's distillator/i.test(text)) return 7;
    if (/I have rather unkindly poisoned the mourners' stew/i.test(text)) return 6;
    if (/Somewhere in this city is Elena's distillator/i.test(text)) return 5;
    if (/The Watch Tower is now surrounded by flapping pigeons/i.test(text)) return 4;
    if (/I've chucked some birdfeed onto the Watch Tower/i.test(text)) return 3;
    if (/Omart will be able to get me over the wall/i.test(text)) return 2;
    if (/I need to talk to Jerico about getting over the wall/i.test(text)) return 1;
    if (/I can start this quest by speaking to Elena/i.test(text)) return 0;
    return undefined;
}

// The BH_FROM value of quest-biohazard.ts. At 12 (the touch paper got) the errand boys may hold the vials in %bioerrand
// bits that the journal does not show (hops.rs2:6-9, chancy.rs2:7-10, devinci.rs2:8-11). The script gives each boy the
// vial the pack holds, and a boy who holds his vial already keeps it and says so; the Varrock gate guard takes a spare
// (east_gate.rs2:13-31). Staged in Elena's house, the script goes on from 10: Elena replaces the sample and the vials
// that the pack lacks (elena.rs2:29-54).
export function biohazardFrom(stage: number): number | undefined {
    if (stage >= 0 && stage <= 7) return stage;
    return stage === 10 || stage === 12 || stage === 14 || stage === 15 ? stage : undefined;
}

// The land from Rimmington to Varrock that quest-biohazard.ts walks at 12: west of it the walk to Rimmington has no
// planned path (the script sails from Ardougne), and Karamja is south of it.
export function biohazardMainland(here: { x: number; z: number; level: number }): boolean {
    return here.level === 0 && here.x >= 2880 && here.x <= 3330 && here.z >= 3200 && here.z <= 3520;
}

export type MournerHqRoom = 'hall' | 'stairs' | 'landing' | 'ward' | 'crate';

// The room of the mourners' headquarters in West Ardougne (maps/m39_51.jm2). Its street door is at 2551,3320, the stairs
// room door at 2546,3325, the door of the ward upstairs at 2547,3325 and the key gate at 2551,3325.
export function mournerHqRoom(here: { x: number; z: number; level: number }): MournerHqRoom | undefined {
    if (here.z > 3327 || here.x > 2555) return undefined;
    if (here.x >= 2542 && here.x <= 2546 && here.z >= 3324) return here.level === 0 ? 'stairs' : here.level === 1 ? 'landing' : undefined;
    if (here.x < 2547 || here.z < 3321) return undefined;
    if (here.level === 1) return here.x >= 2552 && here.z >= 3325 ? 'crate' : 'ward';
    return here.level === 0 ? 'hall' : undefined;
}

const BIO_SAMPLE = 418, BIO_PAPER = 419, BIO_PRIEST_GOWN = 426, BIO_PRIEST_ROBE = 428;

// A stage-12 account on that land with the plague sample and the priest gown and robe walks on from where it stands: a
// staging teleport would destroy the sample (teleport.rs2:94-97). A stage-6 account in the headquarters with the doctors'
// gown goes on there: the bank pass leaves West Ardougne by teleport, and the way back goes over the wall.
export function biohazardInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (stage === 6) return held(BIO_DOCTOR) > 0 && mournerHqRoom(here) ? 6 : undefined;
    const kit = held(BIO_SAMPLE) > 0 && held(BIO_PRIEST_GOWN) > 0 && held(BIO_PRIEST_ROBE) > 0;
    return stage === 12 && kit && biohazardMainland(here) ? 12 : undefined;
}

const BIO_FEED = 422, BIO_PIGEONS = 424, BIO_APPLE = 1984, BIO_DOCTOR = 430, BIO_KEY = 423, BIO_DISTILLATOR = 420;

// The cupboard refuses a second birdfeed while the bank holds one (quest_biohazard.rs2:44-60), and the nurse's
// cupboard a second gown (:109-115): the sweep withdraws a banked one. At 10 and 12 Elena replaces the vials and the
// sample.
export function biohazardHeld(stage: number): readonly number[] {
    if (stage === 2) return [BIO_FEED, BIO_PIGEONS];
    if (stage === 3) return [BIO_PIGEONS];
    if (stage === 5) return [BIO_APPLE];
    if (stage === 6) return [BIO_DOCTOR, BIO_KEY];
    if (stage === 7) return [BIO_DISTILLATOR, BIO_DOCTOR, BIO_KEY];
    // The chemist gives touch paper only when the pack, the bank and the worn slots have none (chemist.rs2:33-36,
    // inv_procs.rs2 obj_gettotal).
    if (stage === 12) return [BIO_PAPER];
    return [];
}

// Underground Pass: %upass (varp 161, quests/quest_upass/configs/quest_upass.constant; complete 10, quest.constant:58).
// King Lathas sets only the started bit of %ibanmulti (king_lathas.rs2:104), and the journal of that state names Koftik
// (upass_journal.rs2:20-27): stage 0 of a started quest. Each later value adds its own line. The well line of 3 comes back
// struck (@str@) once the unicorn is dead (4). 7 and 8 share their lines: the parts of the doll name what is left.
export function upassJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 10;
    if (/Throwing Iban's doll into the Well of the Damned/i.test(text)) return 9;
    if (/After distracting the witch with her cat I was able to steal a/i.test(text)) return 7;
    if (/I have met some dwarfs living here/i.test(text)) return 6;
    if (/After 'feeding' crests and a horn to the well/i.test(text)) return 5;
    if (/After destroying four orbs I was able to climb down a well/i.test(text)) return /@str@Something is watching me/i.test(body) ? 4 : 3;
    if (/I managed to cross the bridge by shooting the stay rope/i.test(text)) return 2;
    if (/I have met Koftik\. He fears these caves/i.test(text)) return 1;
    if (/King Lathas asked me to meet a tracker named Koftik/i.test(text)) return 0;
    return undefined;
}

// Elemental Workshop: %elemental_workshop_bits (varp 299) holds bits, not a stage (quest_elemental_workshop.constant:
// book read 1, key cut 2, water flowing 5, bellows fixed 6, furnace lit 7, workshop entered 13; quest.constant complete
// bit 20). elemental_workshop_journal.rs2 shows read, cut and entered, and once entered one line each for the water,
// the bellows, the furnace and a bar held in the inventory. The stage is 0, 1, 2, or ELEMENTAL_INSIDE plus the flags
// below. The valves, the air lever and the boxes are not shown: the script reads them from the game messages.
export const ELEMENTAL_INSIDE = 100;
export const ELEMENTAL_WATER = 1;
export const ELEMENTAL_BELLOWS = 2;
export const ELEMENTAL_FURNACE = 4;
export const ELEMENTAL_BAR = 8;
export const ELEMENTAL_COMPLETE = 200;
export function elementalJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return ELEMENTAL_COMPLETE;
    if (/I have found a secret door in the Seers Village smithy/i.test(text)) {
        return ELEMENTAL_INSIDE
            + (/I managed to get the waterwheel in the northern water area going/i.test(text) ? ELEMENTAL_WATER : 0)
            + (/The bellows in the eastern air area are now fixed/i.test(text) ? ELEMENTAL_BELLOWS : 0)
            + (/I lit the furnace with lava taken from the trough/i.test(text) ? ELEMENTAL_FURNACE : 0)
            + (/I have made a bar from the elemental ore/i.test(text) ? ELEMENTAL_BAR : 0);
    }
    if (/Cutting open the spine of the book with a blade/i.test(text)) return 2;
    if (/I have found a battered book in a house in Seers Village/i.test(text)) return 1;
    if (/I can start this quest by reading a book found in Seers village/i.test(text)) return 0;
    return undefined;
}
const elementalFlag = (stage: number, flag: number) => stage >= ELEMENTAL_INSIDE && ((stage - ELEMENTAL_INSIDE) & flag) !== 0;
// The bellows take the leather and a thread (the needle stays unused); the bar took the ore and the 4 coal, so the
// pickaxe is not needed either (quest_elemental_workshop.rs2 elemental_workshop_fix_bellows, the furnace).
export function elementalSpent(stage: number): readonly number[] {
    return [
        ...(elementalFlag(stage, ELEMENTAL_BELLOWS) ? [1741, 1734, 1733] : []),
        ...(elementalFlag(stage, ELEMENTAL_BAR) ? [1275, 453] : []),
    ];
}
/**
 * The leather and the needle for the bellows. Each box gives its item once (quest_elemental_workshop.rs2
 * elemental_workshop_box_2 and box_4, bits 14 and 15, which no journal line shows) and the script opens both right after the
 * stairs. So a bot that starts outside a workshop it was in, with neither item, lost them: the tanner and a shop have more.
 */
export const elementalExtra = (stage: number, count: (id: number) => number = () => 1): readonly { id: number; count: number }[] =>
    stage >= ELEMENTAL_INSIDE && !elementalFlag(stage, ELEMENTAL_BELLOWS) ? [1741, 1733].filter(id => count(id) === 0).map(id => ({ id, count: 1 })) : [];
// The book (the workbench needs it) and the key (the odd wall needs it) from the bank; inside, the ore, the bar and a
// full lava bowl too. A lost book or key comes again from the bookcase and the knife (both check the inventory only).
export function elementalHeld(stage: number): readonly number[] {
    if (stage >= ELEMENTAL_INSIDE) return [2886, 2887, 2892, 2893, ...(elementalFlag(stage, ELEMENTAL_FURNACE) ? [] : [2889])];
    return stage >= 2 ? [2886, 2887] : stage === 1 ? [2886] : [];
}
/**
 * The workshop (map 42_154) and the room between the odd wall and its stairs (2708-2710, 3496-3498). The walker knows no way
 * through that wall, so no bank pass can start there: the script goes on with the stage that the journal shows.
 */
export function elementalInPlace(stage: number, here: { x: number; z: number }): number | undefined {
    const below = here.x >= 2688 && here.x <= 2751 && here.z >= 9856 && here.z <= 9919;
    const behindWall = here.x >= 2708 && here.x <= 2710 && here.z >= 3496 && here.z <= 3498;
    return stage >= 2 && (below || behindWall) ? stage : undefined;
}

// Clock Tower: %cogquest (varp 10) bits 0-3, quests/quest_cog/configs/quest_cog.constant (complete 8, quest.constant).
// Stages 1-4 show the same lines in cog_journal.rs2 with one struck "successfully placed" line for each cog on its spindle,
// so the stage is 1 + the struck lines, the same as the varp (+1 for each cog). 5 = all four placed.
export const COG_COLOURS = ['black', 'red', 'white', 'blue'] as const;
export type CogColour = (typeof COG_COLOURS)[number];
export function cogJournalPlaced(body: string): ReadonlySet<CogColour> | undefined {
    const text = journalText(body);
    if (/placed all four cogs successfully/i.test(text) || /QUEST COMPLETE!/i.test(text)) return new Set(COG_COLOURS);
    if (!/find the four coloured cogs/i.test(text)) return /I can start this quest by talking to Brother Kojo/i.test(text) ? new Set() : undefined;
    return new Set([...text.matchAll(/successfully placed the (Black|Red|White|Blue) Cog/gi)].map(m => m[1]!.toLowerCase() as CogColour));
}
export function cogJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 8;
    if (/placed all four cogs successfully/i.test(text)) return 5;
    if (/I can start this quest by talking to Brother Kojo/i.test(text)) return 0;
    const placed = cogJournalPlaced(body);
    return placed === undefined ? undefined : 1 + placed.size;
}
// The black and red part of the tower cellar: the tower ladder foot (2566,9643), the corridor east to the black cog
// (2613,9639) and the corridor south to the red cog. The blue tunnel (x 2615-2617 at z 9640) and the rat area north
// (z 9651 and up) are outside it. A started quest whose account stands here with a bucket of water goes on in place: the
// bank pass would climb out, and the script walks back down.
export function cogCellarBlackRed(here: { x: number; z: number; level: number }): boolean {
    return here.level === 0 && here.x >= 2562 && here.x <= 2613 && here.z >= 9637 && here.z <= 9648;
}

/**
 * The Ring of Charos needs no item: at stage 6 the bot goes on from the laboratory or the garden passage beside it.
 * A bank pass costs about 106 ticks, and the stage's supply steps would fetch the used wire, thread and silver bar again.
 */
export function fenkResumeInPlace(stage: number, here: { x: number; z: number; level: number }): number | undefined {
    return stage === 6 && here.level === 0 && here.x >= 3546 && here.x <= 3556 && here.z >= 3544 && here.z <= 3557 ? 6 : undefined;
}

export function cogResumeInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    if (stage < 1 || stage > 4 || !cogCellarBlackRed(here)) return undefined;
    // A bucket of water (1929) cools the black cog; a held cog (20-23) goes on its spindle first.
    return held(1929) > 0 || [20, 21, 22, 23].some(id => held(id) > 0) ? stage : undefined;
}

// The index in UPASS_ENTRIES: 'koftik' at stage 0, 'cave' at stage 1, a second crossing at 2 to 8 and King Lathas at 9. A stop
// inside the pass goes on at its tile (upassEntry). When that finds no way, the sweep has no walk from there to its bank.
export function upassFrom(stage: number, here?: { x: number; z: number; level: number }): number | undefined {
    const entry: UpassEntry | undefined = stage === 0 ? 'koftik' : stage === 1 ? 'cave' : stage === 9 ? 'lathas'
        : stage >= 2 && stage <= 8 && !(here && (passStep(here) || inUpassMain(here))) ? `again ${stage === 8 ? 7 : stage}` as UpassEntry : undefined;
    return entry && UPASS_ENTRIES.indexOf(entry);
}

// The quest items that a second crossing uses, when a bank holds them: the horn for the well of the paladins, then the doll,
// the gauntlets and the robes of Iban's temple.
export const upassHeld = (stage: number): readonly number[] => stage === 4 ? [UPASS_ITEM.horn]
    : stage === 7 ? [UPASS_ITEM.doll, UPASS_ITEM.gauntlets, UPASS_ITEM.zamrobetop, UPASS_ITEM.zamrobebottom] : [];

// The kit that takes a Waterfall account at stage 5 back into the falls and through steps 6-10: Glarial's amulet (the
// ledge door, quest_waterfall.rs2:264), the urn of ashes (the chalice), a rope (the rock and the dead tree) and 6 each
// of air, earth and water runes (waterfall_pillars.rs2: one of each on each of six pillars). Pack and worn.
const WATERFALL_AMULET = 295, WATERFALL_URN = 296, WATERFALL_PEBBLE = 294, WATERFALL_KEY = 298;
const WATERFALL_LEDGE_KIT: readonly (readonly [number, number])[] = [[WATERFALL_AMULET, 1], [WATERFALL_URN, 1], [954, 1], [556, 6], [557, 6], [555, 6]];
export function waterfallLedgeKit(held: (id: number) => number): boolean {
    return WATERFALL_LEDGE_KIT.every(([id, n]) => held(id) >= n);
}

// The places inside the falls with their own way on: the room of the six pillars, and the same room with the floor raised.
export const WATERFALL_PUZZLE_ROOM = [2561, 9902, 2570, 9917] as const, WATERFALL_RAISED_ROOM = [2598, 9895, 2610, 9920] as const;
const inTiles = (p: { x: number; z: number }, [x0, z0, x1, z1]: readonly [number, number, number, number]) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
// Glarial's tomb, and the ground around its tombstone, where no monster lives.
const GLARIALS_TOMB = [2520, 9795, 2560, 9850] as const, TOMBSTONE_GROUND = [2550, 3438, 2564, 3450] as const;
export const inGlarialsTomb = (at: { x: number; z: number }): boolean => inTiles(at, GLARIALS_TOMB);
type LowHpState = { player?: { worldX: number; worldZ: number } | null; prayers?: { prayerPoints?: number; activePrayers?: readonly boolean[] } } | null | undefined;
const stateTile = (state: LowHpState) => (state?.player ? { x: state.player.worldX, z: state.player.worldZ } : undefined);
/** Whether the walk out of the tomb goes on with no prayer point left: a stop in the tomb logs in between the giants again. */
export function tombWayOut(state: LowHpState, food: boolean): boolean {
    const at = stateTile(state);
    return !food && !!at && (inGlarialsTomb(at) || inTiles(at, TOMBSTONE_GROUND));
}

/** %waterfall_quest after the reward. */
export const WATERFALL_COMPLETE = 10;
/**
 * True while an account stands inside the falls after the quest. The room behind the fire giants opens only with the key of
 * the script, so the script takes the account out, and no other step may start there (hosted run 52698333641 seed 15).
 */
export const leavesFallsAfterQuest = (slug: string, complete: boolean, here: { x: number; z: number } | undefined): boolean =>
    slug === 'waterfall' && complete && !!here && inTiles(here, [2550, 9855, 2610, 9925]);

export type WaterfallWayOn = 'book' | 'puzzle' | 'raised' | 'ledge' | 'tomb' | 'golrie';
/**
 * Where a started quest goes on, from %waterfall_quest (1 Almera, 2 Hudon, 3 the book, 4 in the tomb, 5 in the falls, 6 in the pillar room,
 * 8 the floor raised), the tile and the items. The ledge door asks for the amulet at every stage, and the statue took it
 * at 8. The chest of the tomb gives another one, the coffin another urn, and Golrie another pebble
 * (quest_waterfall.rs2, golrie.rs2 test only the pack).
 */
export function waterfallWayOn(stage: number | undefined, at: { x: number; z: number } | undefined, held: (id: number) => number): WaterfallWayOn | undefined {
    if (stage === undefined || stage < 2) return undefined;
    if (stage === 2) return 'book';
    if (at && stage === 6 && inTiles(at, WATERFALL_PUZZLE_ROOM)) return 'puzzle';
    if (at && stage === 8 && inTiles(at, WATERFALL_RAISED_ROOM)) return 'raised';
    if (held(WATERFALL_AMULET) > 0 && held(WATERFALL_URN) > 0) return 'ledge';
    return held(WATERFALL_PEBBLE) > 0 ? 'tomb' : 'golrie';
}

// Tree Gnome Village (quest-tree.ts), maps/m39_49.jm2 and m39_50.jm2.
export const TREE_MONTAI_START = { x: 2523, z: 3209, level: 0 } as const;
// Beside Elkoy, outside the maze (^elkoy_entrance_coord 2504,3192).
export const TREE_ELKOY_START = { x: 2504, z: 3192, level: 0 } as const;
const TREE_LOGS = 1511, TREE_ORB = 587, TREE_ORBS = 588;

// The places where the script cannot take its usual way. The Khazard stronghold: the room behind the crumbled wall, the
// room with the ladder and the door, and the loft with the chest. The gnome village: inside the fence, and the pocket
// outside its loose railing, where Elkoy brings the player (^elkoy_maze_coord 2515,3159). The battlefield: north of
// Montai's camp to the warlord.
export type TreePlace = 'wall room' | 'ladder room' | 'loft' | 'pocket' | 'village' | 'battlefield';
export function treePlace(p: { x: number; z: number; level: number }): TreePlace | undefined {
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (p.level === 1) return within(2498, 2512, 3248, 3262) ? 'loft' : undefined;
    if (p.level !== 0) return undefined;
    if (within(2507, 2512, 3254, 3257)) return 'wall room';
    if (within(2500, 2506, 3251, 3259)) return 'ladder room';
    if (within(2514, 2520, 3158, 3160)) return 'pocket';
    if (within(2514, 2547, 3161, 3175) || within(2522, 2547, 3158, 3160)) return 'village';
    if (within(2430, 2510, 3227, 3262) || within(2430, 2500, 3263, 3320)) return 'battlefield';
    return undefined;
}

// The ground of stages 1-8: the maze, Montai's camp and the places above.
export function treeGround(p: { x: number; z: number; level: number }): boolean {
    return treePlace(p) !== undefined || (p.level === 0 && p.x >= 2480 && p.x <= 2560 && p.z >= 3150 && p.z <= 3262);
}

// tree_journal.rs2 keeps earlier lines struck through, so test the latest stage first.
export function treeJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 9;
    if (/I should return them now to\s+King Bolren/i.test(text)) return 8;
    if (/I should retrieve the\s+two remaining orbs\s+from the\s+warlord/i.test(text)) return 7;
    if (/I should return the\s+orb\s+to\s+King Bolren\s+immediately/i.test(text)) return 6;
    if (/With the\s+Khazard stronghold\s+exposed I should get inside/i.test(text)) return 5;
    if (/find the\s+three Gnome\s+trackers\s+who have the\s+firing coordinates/i.test(text)) return 4;
    if (/I should speak to\s+Montai\s+again/i.test(text)) return 3;
    if (/I need to bring Montai\s+logs\s+to fortify/i.test(text)) return 2;
    if (/Commander Montai\s*,\s*North\s+of the maze\s*,\s*can help me get it/i.test(text)) return 1;
    return undefined;
}

// The Tourist Trap: %desertrescue (varp 197), quests/quest_desertrescue/configs/desertrescue.constant. The active lines of
// desertrescue_journal.rs2, from the highest stage down. One text covers Ana in the barrel (19-26) and one Irena's
// reward (27-29): the lowest stage stands for each, and quest-desertrescue.ts reads the rest from the place and the pack.
export function desertrescueJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 30;
    if (/I should talk to Irena at the shantay pass/i.test(text)) return 27;
    if (/I need to get Ana \(and her barrel\) out/i.test(text)) return 19;
    if (/I have to find some way of getting Ana out/i.test(text)) return 18;
    if (/I am sure Ana is down here somewhere/i.test(text)) return 17;
    if (/Now I have a pineapple|gave me a Tenti pineapple, but I seem to have misplaced it/i.test(text)) return 16;
    if (/I've made a prototype dart/i.test(text)) return 15;
    if (/I've made the prototype dart tip/i.test(text)) return 14;
    if (/if I make him a prototype/i.test(text)) return 13;
    if (/I managed to distract captain Siad/i.test(text)) return 12;
    if (/if I can steal the plans/i.test(text)) return 11;
    if (/I need to get the mine guard a 'Tenti' pineapple/i.test(text)) return 10;
    if (/I should head deeper into the mine/i.test(text)) return 9;
    if (/I should head into the mine and look for Ana/i.test(text)) return 8;
    if (/I need to trade my desert robes/i.test(text)) return 7;
    if (/I should try to undo the locks on the slave/i.test(text)) return 6;
    if (/I should look around this desert mining camp/i.test(text)) return 5;
    if (/I believe that Ana may be inside a desert mining camp/i.test(text)) return 4;
    if (/I have a feeling Ana must be around here/i.test(text)) return 3;
    if (/I need to head into the desert and search for Ana/i.test(text)) return 1;
    if (/I can start this quest by speaking to Irena/i.test(text)) return 0;
    return undefined;
}

// The slave swaps his clothes for the desert clothes at 8 (mining_slave.rs2). The anvil takes the bar at 14 and the dart
// ten feathers at 15 (quest_desertrescue.rs2).
const DR_DESERT_CLOTHES = [1833, 1835, 1837], DR_SLAVE_CLOTHES = [1844, 1845, 1846];
const DR_HAMMER = 2347, DR_BAR = 2349, DR_FEATHER = 314, DR_GATE_KEY = 1839, DR_PINEAPPLE = 1851, DR_ANA = 1842;
// The key of Captain Siad's chest, the plans in it, the dart tip and the dart: each until the step that uses it.
const DR_STAGE_ITEM: Readonly<Record<number, number>> = { 11: 1852, 12: 1850, 13: 1850, 14: 1853, 15: 1849 };
const desertrescueStageItem = (stage: number): readonly number[] => (DR_STAGE_ITEM[stage] === undefined ? [] : [DR_STAGE_ITEM[stage]!]);

/**
 * The step from 11 to 15 that the quest items still allow. The anvil and the chest check items and not the stage
 * (quest_desertrescue.rs2:344, 582-676), and Al Shabim gives another key to an account with neither the key nor the plans
 * (al_shabim.rs2:17-23). So a lost dart is made again from the tip, a lost tip from the plans, and lost plans from the key.
 */
export function desertrescueStep(stage: number, count: (id: number) => number): number {
    if (stage < 12 || stage > 15 || count(DR_STAGE_ITEM[stage]!) > 0) return stage;
    if (stage === 15 && count(DR_STAGE_ITEM[14]!) > 0) return 14;
    return stage > 12 && count(DR_STAGE_ITEM[13]!) > 0 ? 13 : 11;
}
export function desertrescueSpent(stage: number, count?: (id: number) => number): readonly number[] {
    // The slave trades his clothes again for another desert set (mining_slave.rs2:16-23).
    const clothes = stage >= 8 && !(count && stage < 27 && DR_SLAVE_CLOTHES.some((id) => count(id) === 0));
    const step = count ? desertrescueStep(stage, count) : stage;
    return [...(clothes ? DR_DESERT_CLOTHES : []), ...(step >= 14 ? [DR_HAMMER, DR_BAR] : []), ...(step >= 15 ? [DR_FEATHER] : [])];
}
export function desertrescueHeld(stage: number, count?: (id: number) => number): readonly number[] {
    if (stage >= 27) return [];
    const lost = count !== undefined && desertrescueStep(stage, count) < stage;
    const making = lost ? [11, 12, 14, 15].map((s) => DR_STAGE_ITEM[s]!).filter((id) => id !== DR_STAGE_ITEM[stage]) : [];
    return [...(stage >= 8 ? DR_SLAVE_CLOTHES : []), ...(stage >= 4 ? [DR_GATE_KEY] : []), ...desertrescueStageItem(stage), ...making,
        ...(stage === 16 ? [DR_PINEAPPLE] : stage === 19 ? [DR_ANA] : [])];
}

// Where quest-desertrescue.ts can go on: the desert south of the Shantay Pass with the Bedabin camp and the mining camp
// (maps/m49_47.jm2 to m51_48.jm2), Captain Siad's office, the mine (m51_147.jm2), and from 13 to 15 the way from the pass
// to the chickens of Lumbridge, because a failed roll takes the bar or the feathers.
function desertrescueGround(stage: number, p: { x: number; z: number; level: number }): 'desert' | 'camp' | 'north' | undefined {
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (p.level === 1) return (stage === 11 || stage === 12) && within(3284, 3293, 3031, 3037) ? 'camp' : undefined;
    if (p.level !== 0) return undefined;
    if (within(3264, 3327, 9408, 9471)) return stage === 9 || stage === 10 || stage >= 16 ? 'camp' : undefined;
    if (within(3274, 3306, 3011, 3043)) return 'camp';
    if (within(3130, 3330, 2990, 3116)) return 'desert';
    return stage >= 13 && stage <= 15 && within(3200, 3330, 3117, 3320) ? 'north' : undefined;
}
// In place when the pack and the worn slots hold what the rest of the quest takes. Al Shabim gives a lost pineapple again.
export function desertrescueInPlace(stage: number, here: { x: number; z: number; level: number }, held: (id: number) => number): number | undefined {
    const ground = stage >= 1 ? desertrescueGround(stage, here) : undefined;
    if (!ground) return undefined;
    if (stage >= 27 || (stage === 19 && held(DR_ANA) > 0)) return stage;
    if (stage === 19 && ground !== 'camp') return undefined;
    const has = (ids: readonly number[]) => ids.every(id => held(id) >= (id === DR_FEATHER ? 10 : 1));
    // At 8 the page on which the slave takes the clothes may still be open.
    const clothes = stage < 8 || (stage === 8 && !has(DR_SLAVE_CLOTHES)) ? DR_DESERT_CLOTHES : DR_SLAVE_CLOTHES;
    const forge = stage <= 12 ? [DR_HAMMER, DR_BAR, DR_FEATHER] : stage === 13 ? [DR_HAMMER] : [];
    return has([...clothes, ...forge, ...(stage >= 4 ? [DR_GATE_KEY] : []), ...desertrescueStageItem(stage)]) ? stage : undefined;
}

export const QUEST_RESUME: Readonly<Record<string, QuestResume>> = {
    murder: { key: 'murder', title: /Murder Mystery/i, stage: murderJournalStage, complete: 2, held: () => MURDER_HELD },
    // quest-scorpion.ts goes on after the Seer (FROM 2): the three catches have no stage check
    // (quest_scorpcatcher.rs2:14-39), so journal stages 2 and 3 both go on there. With the Barcrawl card in the pack the
    // script signs the bars left from where the account stands, so the sweep stages it in place; without the card it
    // starts west of the Barbarian Outpost gate (debug preset quest_scorpion_s2). A cage that holds scorpion B also goes on
    // in place: the script skips the outpost. Stage 1 (Thormac gave the empty cage)
    // goes on at the Seers (FROM 1, seer.rs2 case scorpcatcher_started) with the cage from the bank. The tour (barcrawl.ts
    // SCORPION_TOUR) signs bars and catches scorpion C before the Seer, so a card in the pack goes on in place at stage 1
    // too, and a cage with C (462) stands for the empty one.
    scorpion: {
        inPlace: scorpionInPlace,
        key: 'scorpcatcher', title: /Scorpion Catcher/i, stage: scorpionJournalStage, complete: 6,
        from: (stage) => (stage >= 2 ? 2 : stage === 1 ? 1 : undefined),
        // Without a cage, any banked cage comes along from stage 2 on. With none left, Thormac beside the Seers gives an empty
        // one (thormac.rs2 thormac_lost_cage), and the three scorpions are caught again.
        held: (stage, count) => (stage === 1 && !(count && SCORPION_CAGES_WITH_C.some((id) => count(id) > 0)) ? [SCORPION_CAGE_EMPTY]
            : stage > 1 && count && !SCORPION_CAGES.some((id) => count(id) > 0) ? SCORPION_CAGES : []),
        start: (stage, held, here) => (here && (held(BARCRAWL_CARD) > 0 || (stage > 1 && barcrawlDoneByCage(held))) ? here
            : stage === 1 || !SCORPION_CAGES.some((id) => held(id) > 0) ? SCORPION_SEERS : SCORPION_OUTPOST_WEST),
    },
    // On the quest ground the script goes on where the account stands: the prep has its kit, and the way to a bank is
    // longer than the rest of most stages. Montai takes the six logs at 2 (commander_montai.rs2). The chest gives the orb
    // again at 5 and 6, and the warlord the orbs at 7 and 8, when the pack and the bank hold none (quest_tree.rs2,
    // khazard_warlord.rs2), so a lost orb needs no refusal.
    tree: {
        key: 'tree', title: /Tree Gnome Village/i, stage: treeJournalStage, complete: 9,
        spent: (stage) => (stage >= 3 ? [TREE_LOGS] : []),
        held: (stage) => (stage === 6 ? [TREE_ORB] : stage === 8 ? [TREE_ORBS] : []),
        start: (stage, held) => ((stage === 6 && held(TREE_ORB) > 0) || (stage === 8 && held(TREE_ORBS) > 0) ? TREE_ELKOY_START : TREE_MONTAI_START),
        inPlace: (stage, here, held) => (stage >= 1 && treeGround(here) && (stage >= 3 || held(TREE_LOGS) >= 6) ? stage : undefined),
    },
    desertrescue: {
        key: 'desertrescue', title: /Tourist Trap/i, stage: desertrescueJournalStage, complete: 30,
        spent: desertrescueSpent, held: desertrescueHeld, inPlace: desertrescueInPlace,
    },
    // waterfall_journal.rs2 keeps the lines of the earlier stages struck through, so the latest stage is tested first.
    // Stage 5 (entered the falls) goes on in place with the ledge kit: waterfall.ts goes back in by the ledge door. The
    // live MoreHaggis run left the falls at 2527,3413 at stage 5, and its next login failed with "waterfall stage
    // unobserved within deadline" because this reader knew stages 3 and 10 only.
    waterfall: {
        key: 'waterfall', title: /Waterfall Quest/i, complete: WATERFALL_COMPLETE,
        stage: body => {
            const text = journalText(body);
            if (/QUEST COMPLETE!/i.test(text)) return 10;
            if (/worked out how to raise the floor/i.test(text)) return 8;
            if (/I found a Chalice within Baxtorian Falls/i.test(text)) return 6;
            if (/used it to enter Baxtorian Falls/i.test(text)) return 5;
            if (/I have managed to enter the tomb of Glarial/i.test(text)) return 4;
            if (/Glarial's pebble was hidden in a cave under the Tree Gnome Village/i.test(text)) return 3;
            if (/I found Hudon a short raft ride/i.test(text)) return 2;
            return /I spoke to Almera in a house/i.test(text) ? 1 : undefined;
        },
        start: (_stage, _held, here) => here,
        held: stage => [...(stage === 8 ? [] : [WATERFALL_AMULET]), WATERFALL_URN, WATERFALL_PEBBLE, WATERFALL_KEY],
        // The runes are on the pillars from stage 8.
        spent: stage => stage === 8 ? [556, 557, 555] : [],
        inPlace: (stage, here, held) => {
            const way = waterfallWayOn(stage, here, held);
            if (way === 'raised' && held(WATERFALL_URN) > 0) return stage;
            if (way === 'puzzle' && held(WATERFALL_AMULET) > 0 && held(WATERFALL_URN) > 0) return stage;
            return (stage === 5 || stage === 6) && waterfallLedgeKit(held) ? stage : undefined;
        },
    },
    death: { key: 'death', title: /Death Plateau/i, stage: deathJournalStage, complete: 800, from: deathFrom, spent: deathSpent, held: deathHeld },
    haunted: { key: 'haunted', title: /Ernest the Chicken/i, stage: hauntedJournalStage, complete: HAUNTED_COMPLETE, spent: hauntedSpent, held: hauntedHeld, inPlace: hauntedInPlace },
    // Thurgo eats the redberry pie at stage 2 -> 3 (quest_squire.rs2:125-151), and the sword takes the bars at 6.
    squire: {
        key: 'squire', title: /Knight's Sword/i, stage: squireJournalStage, complete: 7,
        spent: (stage, count) => (stage < 3 ? [] : stage === 6 && count?.(SQUIRE_SWORD) ? [SQUIRE_PIE, SQUIRE_BAR] : [SQUIRE_PIE]),
        held: squireHeld, start: squireStart, inPlace: squireInPlace, opener: SQUIRE_OPENER,
    },
    // Sanfew takes the four enchanted meats at 2 -> 3 (sanfew.rs2:55-64). At 2 an earlier run can have dipped some
    // meats in the cauldron: the sweep withdraws a banked enchanted meat, and quest-druid.ts dips only the others.
    itgronigen: {
        key: 'itgronigen', title: /Observatory Quest/i, stage: itgronigenJournalStage, complete: 7, spent: itgronigenSpent, held: itgronigenHeld,
    },
    druid: {
        key: 'druid', title: /Druidic Ritual/i, stage: druidJournalStage, complete: 4,
        // At 2 a dipped meat in the pack stands for its raw one.
        spent: (stage, count) => (stage >= 3 ? DRUID_RAW_MEATS : stage < 2 ? [] : DRUID_RAW_MEATS.filter((_, k) => (count?.(DRUID_ENCHANTED_MEATS[k]!) ?? 0) > 0)),
        held: (stage) => (stage === 2 ? DRUID_ENCHANTED_MEATS : []),
    },
    // The pack has no item that the quest takes: the barman's 5 coins come from the staged 20.
    arena: { key: 'arena', title: /Fight Arena/i, stage: arenaJournalStage, complete: 14, from: arenaFrom, inPlace: arenaInPlace },
    demon: { key: 'demon', title: /Demon Slayer/i, stage: demonJournalStage, complete: 30, spent: demonSpent, held: demonHeld },
    // quest-crest.ts goes on from the start tile beside Dimintheis at every stage 1-10: each later block starts with a
    // teleport (the Lumbridge teleport and the toll gate into Al Kharid at 5-7, the Varrock teleport at 10).
    crest: { key: 'crest', title: /Family Crest/i, stage: crestJournalStage, complete: 11, spent: crestSpent, held: crestHeld, extra: crestExtra },
    fenk: {
        key: 'creatureoffenkenstrain', title: /Creature of Fenkenstrain/i, complete: 8,
        stage(body) {
            const text = journalText(body);
            if (/quest complete/i.test(text)) return 8;
            if (/stop Fenkenstrain's experiments/i.test(text)) return 6;
            if (/up the Tower to destroy it/i.test(text)) return 5;
            if (/wants to talk to me/i.test(text)) return 4;
            if (/ordered me to repair the lightning conductor/i.test(text)) return 3;
            if (/I need to bring Fenkenstrain a needle/i.test(text)) return 2;
            if (/I need to find these body parts/i.test(text)) return 1;
            if (/I can start this quest|I should go up to the castle/i.test(text)) return 0;
            return undefined;
        },
        spent: stage => [...(stage >= 2 ? [952, 995] : []), ...(stage >= 3 ? [1733, 1734] : []), ...(stage >= 4 ? [1794, 2355] : [])],
        inPlace: fenkResumeInPlace,
    },
    // The script reads each finer step from the varps, and the sweep's kit comes from them too (ahoy.ts ahoyNeeds).
    ahoy: { key: 'ahoy', title: /Ghosts Ahoy/i, stage: ahoyJournalStage, complete: 8, inPlace: ahoyResumeInPlace },
    mdaughter: { key: 'mdaughter', title: /Mountain Daughter/i, stage: mdaughterJournalStage, complete: 70, inPlace: mdaughterResumeInPlace },
    hauntedmine: { key: 'hauntedmine', title: /Haunted Mine/i, stage: hauntedmineJournalStage, complete: 11, spent: hauntedmineSpent, held: hauntedmineHeld, inPlace: hauntedmineInPlace },
    // The candles and Excalibur are tradeable=no (quest_arthur.obj:16,63,94): an earlier run at stage 4 can have made
    // the candle (candle_maker.rs2:11) or got Excalibur (beggar.rs2:122), and the sweep withdraws a banked one. A banked
    // Excalibur also hides the Lady's offer (lady_of_the_lake.rs2:4). The candle maker takes the wax before Thrantax
    // (candle_maker.rs2:10), the beggar the bread before the crystal (beggar.rs2:114); at stage 5 the bread stays
    // staged, so a lost Excalibur is got again.
    merlin: {
        key: 'arthur', title: /Merlin's Crystal/i, stage: merlinJournalStage, complete: 7, from: (stage) => MERLIN_FROM[stage],
        held: (stage) => (stage === 4 ? [MERLIN_LIT_CANDLE, MERLIN_UNLIT_CANDLE, MERLIN_EXCALIBUR] : stage === 5 ? [MERLIN_EXCALIBUR] : []),
        spent: (stage) => (stage >= 6 ? [MERLIN_WAX, MERLIN_BREAD] : stage === 5 ? [MERLIN_WAX] : []),
    },
    chompybird: { key: 'chompybird', title: /Big Chompy Bird Hunting/i, stage: chompybirdJournalStage, complete: 65, spent: chompybirdSpent, held: chompybirdHeld, extra: chompybirdExtra, inPlace: chompybirdInPlace },
    dragon: { key: 'dragon', title: /Dragon Slayer/i, stage: dragonJournalStage, complete: 100, from: dragonFrom, held: dragonHeld, spent: dragonSpent, extra: dragonExtra, start: dragonStart, inPlace: dragonInPlace },
    ikov: { key: 'ikov', title: /Temple of Ikov/i, stage: ikovJournalStage, complete: 80, from: ikovFrom, held: ikovHeld, spent: ikovSpent, inPlace: ikovInPlace },
    // After Merlin the script starts from any tile: a bank pass does not go back to King Arthur.
    grail: {
        key: 'grail', title: /Holy Grail/i, stage: grailJournalStage, complete: 10, from: grailFrom, held: grailHeld, spent: grailSpent, extra: grailExtra,
        inPlace: grailInPlace, start: (stage, _held, here) => (stage >= 3 ? here : undefined),
    },
    gobdip: {
        key: 'gobdip', title: /Goblin Diplomacy/i, stage: gobdipJournalStage, complete: 6, spent: gobdipSpent, extra: gobdipExtra, held: gobdipHeld,
        start: () => GOBDIP_GENERALS,
    },
    // The mouse hole takes the cheese before the magnet unlocks the back door (quest_ball.rs2:80-86, 111-112). The
    // cupboard gives a magnet and the fountain a shed key only when the pack and the bank hold none (:67-70, :163-165),
    // so the sweep withdraws a banked one.
    ball: {
        key: 'ball', title: /Witch's House/i, stage: ballJournalStage, complete: 7, inPlace: ballInPlace,
        spent: (stage) => (stage >= 3 ? [BALL_CHEESE] : []),
        held: (stage) => (stage === 1 || stage === 2 ? [BALL_MAGNET] : stage === 3 || stage === 5 ? [BALL_SHED_KEY] : []),
    },
    regicide: {
        key: 'regicide', title: /Regicide/i, stage: regicideJournalStage, complete: 15, from: regicideFrom, spent: regicideSpent, held: regicideHeld,
        // The script begins stage 11 with a teleport, so the sweep does not walk to King Lathas's room first. A run that
        // lost parts of the bomb crosses the pass first and starts in Ardougne.
        start: (stage, held, here) => (stage === 11 && !regicideGathers(stage, held) ? here : undefined),
        inPlace: (stage, here, held) => (regicidePart(stage, here, held) === undefined ? undefined : regicideFrom(stage)),
    },
    prince: { key: 'prince', title: /Rescue Of Prince Ali|Prince Ali Rescue/i, stage: princeJournalStage, complete: 110, spent: princeSpent, held: princeHeld },
    troll: { key: 'troll', title: /Troll Stronghold/i, stage: trollJournalStage, complete: 50, from: trollFrom, held: trollHeld, inPlace: trollInPlace },
    mortton: { key: 'mortton', title: /Shades of Mort'ton/i, stage: morttonJournalStage, complete: 85, spent: morttonSpent, held: morttonHeld, inPlace: morttonInPlace },
    eadgar: { key: 'eadgar', title: /Eadgar's Ruse/i, stage: eadgarJournalStage, complete: 110, from: eadgarFrom, spent: eadgarSpent, held: eadgarHeld },
    druidspirit: {
        key: 'druidspirit', title: /Nature Spirit/i, stage: druidspiritJournalStage, complete: 110, from: druidspiritFrom, spent: druidspiritSpent,
        held: druidspiritHeld,
    },
    trolllove: { key: 'troll_love', title: /Troll Romance/i, stage: trollloveJournalStage, complete: 45, from: trollloveFrom, spent: trollloveSpent, held: trollloveHeld, start: trollloveStart },
    routequest: { key: 'routequest', title: /In Search of the Myreque/i, stage: routequestJournalStage, complete: 105, spent: routequestSpent },
    // The blanket that the account took from the den before a stop at 10.
    drunkmonk: {
        key: 'drunkmonk', title: /Monk's Friend/i, stage: drunkmonkJournalStage, complete: 80, spent: drunkmonkSpent,
        held: (stage) => (stage === 10 ? [DRUNKMONK_BLANKET] : []),
    },
    // The pass for Morris's gate at 1 to 3, and the red vine worm of a run that dug it or its giant carp; the trophy for the
    // dwarf at 4, where the contest kit stays in the bank. A run without the pass gets another one from the dwarf
    // (mountain_dwarf.rs2 tunnel_dwarf_spare_pass). With it the dwarf has nothing to say: the run goes on outside the loose
    // railing, or in the contest with its worm or carp outside the gate. Practice: extra:fishing-contest-resume-2,
    // extra:fishing-contest-resume-3, extra:fishing-contest-resume-3-no-kit.
    fishingcompo: {
        key: 'fishingcompo', title: /Fishing Contest/i, stage: fishingcompoJournalStage, complete: 5, from: fishingcompoFrom,
        spent: (stage, count) => (stage >= 4 ? [952, 307, 313, 1550, 995] : stage >= 2 ? [995, ...(count && contestCatch(count).length ? [952] : []), ...(stage === 3 ? [1550] : [])] : []),
        held: (stage, count) => (stage === 1 ? [27, ...(count && count(RED_VINE_WORM) > 0 ? [RED_VINE_WORM] : [])] : stage === 4 ? [26, ...(count && count(26) === 0 ? [27] : [])] : stage >= 2 ? [27, ...(count ? contestCatch(count) : [])] : []),
        start: (stage, held) => (stage < 1 || stage > 3 ? undefined : held(27) === 0 ? { x: 2820, z: 3487, level: 0 } : stage >= 2 && contestCatch(held).length ? { x: 2645, z: 3459, level: 0 } : { x: 2660, z: 3505, level: 0 }),
        inPlace: fishingcompoInPlace,
    },
    // Fred takes the balls one at a time until %sheep reaches 20, then the last one with the completion
    // (fred_the_farmer.rs2:64-84): the 20 staged balls cover every stage.
    sheep: { key: 'sheep', title: /Sheep Shearer/i, stage: sheepJournalStage, complete: 22, from: (stage) => (stage >= 1 && stage <= 20 ? 1 : undefined) },
    dig: { key: 'itexam', title: /The Dig Site/i, stage: digJournalStage, complete: 9, from: digFrom, held: digHeld, spent: digSpent, extra: digExtra, inPlace: digInPlace },
    itwatchtower: {
        key: 'itwatchtower', title: /Watch Tower/i, stage: itwatchtowerJournalStage, complete: 13, from: itwatchtowerFrom, spent: itwatchtowerSpent,
        held: itwatchtowerHeld,
    },
    horror: {
        key: 'horror',
        title: /Horror from the Deep/i,
        stage: horrorJournalStage,
        complete: 10,
        from: horrorFrom,
        spent: horrorSpent,
        held: horrorHeld,
        start: horrorStart,
    },
    // Stage 3 goes to Sir Amik (sweep.ts finishBlackKnight).
    blackknight: {
        key: 'fortress', title: /Black Knights?'?s? Fortress/i, stage: blackknightJournalStage, complete: 4,
        from: (stage) => (stage >= 1 && stage <= 3 ? stage : undefined), spent: blackknightSpent,
        start: (stage) => (stage < 3 ? FORTRESS_FRONT : undefined), inPlace: blackknightInPlace,
    },
    // A stop at sea leaves the account on the platform or the island, with no walk to a bank: the script goes on there.
    // Stage 5 lasts one crossing (platform Holgart sets it and rows to the island), so it goes on only from the island.
    seaslug: {
        key: 'seaslug', title: /Sea Slug/i, stage: seaslugJournalStage, complete: 12, spent: seaslugSpent, held: seaslugHeld,
        inPlace: (stage, here) => {
            const sea = stage >= 3 ? seaslugAtSea(here) : undefined;
            return sea && (stage !== 5 || sea === 'island') ? stage : undefined;
        },
    },
    misc: {
        key: 'misc', title: /Throne of Miscellania/i, stage: miscJournalStage, complete: 100, spent: miscSpent, held: miscHeld,
    },
    tbwt: {
        key: 'tbwt',
        title: /Tai Bwo Wannai Trio/i,
        stage: tbwtJournalStage,
        complete: TBWT_COMPLETE,
        from: tbwtFrom,
        spent: tbwtSpent,
        held: tbwtHeld,
        start: tbwtStart,
        inPlace: tbwtInPlace,
    },
    junglepotion: {
        key: 'junglepotion', title: /Jungle Potion/i, stage: junglepotionJournalStage, complete: 12, held: junglepotionHeld,
        inPlace: (stage, here) => junglepotionInPlace(stage, here),
    },
    zombiequeen: {
        key: 'zombiequeen', title: /Shilo Village/i, stage: shiloJournalStage, complete: SHILO_STAGE.complete, spent: shiloSpent, held: shiloHeld,
        inPlace: shiloInPlace,
    },
    grandtree: {
        key: 'grandtree', title: /The Grand Tree/i, stage: grandtreeJournalStage, complete: 160, held: grandtreeHeld,
        inPlace: (stage, here) => grandtreeInPlace(stage, here),
    },
    viking: {
        key: 'viking',
        title: /The Fremennik Trials/i,
        stage: vikingJournalStage,
        complete: 10,
        from: vikingFrom,
        spent: vikingSpent,
        held: vikingHeld,
        extra: vikingExtra,
        start: vikingStart,
        // In the Seer's trial everything is in the bank, and quest-viking.ts goes on from any room of the house.
        inPlace: (stage, here) => (stage === 7 && vikingSeerHouse(here) ? 7 : undefined),
    },
    elena: { key: 'elena', title: /Plague City/i, stage: elenaJournalStage, complete: 29, from: elenaFrom, spent: elenaSpent, held: elenaHeld, inPlace: elenaInPlace },
    biohazard: { key: 'biohazard', title: /Biohazard/i, stage: biohazardJournalStage, complete: 16, from: biohazardFrom, held: biohazardHeld, inPlace: biohazardInPlace },
    upass: { key: 'upass', title: /Underground Pass/i, stage: upassJournalStage, complete: 10, from: upassFrom, held: upassHeld, inPlace: upassEntry },
    // quest-cog.ts reads the struck cog lines itself (cogJournalPlaced) and skips each cog that is on its spindle.
    elemental: { key: 'elemental_workshop', title: /Elemental Workshop/i, stage: elementalJournalStage, complete: ELEMENTAL_COMPLETE, spent: elementalSpent, held: elementalHeld, extra: elementalExtra, inPlace: elementalInPlace },
    cog: { key: 'cog', title: /Clock Tower/i, stage: cogJournalStage, complete: 8, inPlace: cogResumeInPlace },
};

/** Gertrude's Cat: %fluffs (varp 180) from the lines of quests/quest_fluffs/scripts/fluffs_journal.rs2. */
export function fluffsJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 6;
    if (/I gave Fluffs her kitten back/i.test(text)) return 5;
    if (/I gave the cat milk and sardines/i.test(text)) return 4;
    if (/I found the lost cat but it won't come back/i.test(text)) return 3;
    if (/I spoke to Shilop/i.test(text)) return 2;
    return /I accepted the challenge of finding Gertrude's lost cat/i.test(text) ? 1 : undefined;
}

// Quests whose script or sweep branch reads a started journal itself: the journal stage parsers of mm (mm-helpers.ts
// mmJournal), legends (legendsJournalStage), priestperil, zanaris, rj and totem, the journal-flag branches of cook, doric, fluffs, hetty, hunt, imp, priest, runemysteries, sheepherder and vampire, the varps that golem, feud, roving and treasure read, and the held armour and Ceril's greeting of hazeelcult.
export const SELF_RESUME: ReadonlySet<string> = new Set([
    'cook', 'doric', 'dwarfrock', 'feud', 'fluffs', 'golem', 'hazeelcult', 'hetty', 'hunt', 'imp', 'legends', 'mm', 'priest', 'priestperil', 'rj', 'roving',
    'runemysteries', 'sheepherder', 'totem', 'treasure', 'vampire', 'zanaris',
]);

// Dwarf Cannon runs its script alone (the sweep has no route to it) and reads the journal there (dwarfcannonJournal).
const DIRECT_RESUME: ReadonlySet<string> = new Set(['dwarfcannon']);

// Hetty has the ingredients and the potion waits in her cauldron (hetty_journal.rs2, stage 2): only the drink is left.
export const hettyPotionWaits = (body: string): boolean | undefined => {
    const text = journalText(body);
    return /I should drink from the cauldron/i.test(text) ? true : /Hetty needs me to bring her/i.test(text) ? false : undefined;
};

// A quest that can go on from a started journal.
export function questResumable(slug: string): boolean {
    return SELF_RESUME.has(slug) || DIRECT_RESUME.has(slug) || Object.hasOwn(QUEST_RESUME, slug);
}

// The quest points that the start of a quest tests: the Champions' Guild door before the guildmaster of Dragon Slayer
// (live quest_board:dragon: "The door won't open - you need at least 32 Quest Points"), the Heroes' Guild for Heroes'
// Quest and the Legends' Guild for Legends' Quest. The server sends %qp (varp 101, packages/core/src/guild-facts.ts).
export const QUEST_POINTS_REQUIRED: Readonly<Record<string, number>> = { dragon: 32, hero: 55, legends: 107 };

export type QuestEntry =
    | { readonly kind: 'run' }
    | { readonly kind: 'resume'; readonly resume: QuestResume }
    | { readonly kind: 'refuse'; readonly reason: string };

export type QuestResumeStart =
    | {
        readonly kind: 'resume'; readonly from: number; readonly spent: readonly number[]; readonly held: readonly number[];
        readonly extra: readonly { readonly id: number; readonly count: number }[];
        // The script goes on where the account stands: the sweep hands over with no bank pass (QuestResume.inPlace).
        readonly inPlace?: true;
    }
    | { readonly kind: 'refuse'; readonly reason: string };

export type QuestVitals = { readonly prayer: number; readonly hp: number; readonly maxHp: number; readonly magic: number };
/** The points, hitpoints and Magic level now, for the vitals of a QuestResumeAt. */
export const questVitals = (st: { prayers?: { prayerPoints?: number }; skills?: readonly { name: string; level: number }[] } | null | undefined, p: { hp: number; maxHp: number }): QuestVitals =>
    ({ prayer: st?.prayers?.prayerPoints ?? 0, hp: p.hp, maxHp: p.maxHp, magic: st?.skills?.find((k) => k.name === 'Magic')?.level ?? 1 });
export type QuestResumeAt = { readonly here: { x: number; z: number; level: number }; readonly held: (id: number) => number; readonly varp?: ReadVarp; readonly vitals?: QuestVitals };

// What the sweep does with the journal stage that it read: the script's FROM value and the items to leave out or fetch,
// or a named refusal. With `at` (the entry tile and the items held), a quest with inPlace can go on where it stands.
export function resumeStart(resume: QuestResume, name: string, stage: number, at?: QuestResumeAt): QuestResumeStart {
    if (stage >= resume.complete) return { kind: 'refuse', reason: `refused: ${name} journal stage ${stage} is complete` };
    const here = at && resume.inPlace?.(stage, at.here, at.held, at.vitals);
    if (here !== undefined) return { kind: 'resume', from: here, spent: [], held: [], extra: [], inPlace: true };
    const from = resumeFrom(resume, stage, at?.here);
    if (from === undefined) {
        const tile = at && resume.inPlace ? ` or from ${at.here.x},${at.here.z},${at.here.level}` : '';
        return { kind: 'refuse', reason: `refused: ${name} journal stage ${stage} has no resume from the start tile${tile}` };
    }
    return { kind: 'resume', from, spent: resume.spent?.(stage, at?.held, at?.varp) ?? [], held: resume.held?.(stage, at?.held) ?? [], extra: resume.extra?.(stage, at?.held) ?? [] };
}

type StageRows = Pick<QuestResumeStart & { kind: 'resume' }, 'spent' | 'held' | 'extra'>;
type ItemCount = (id: number) => number;

/**
 * The rows of a resumed stage with the bank in view. `login` counts the pack and the worn slots, where a banked quest
 * item looks lost. `owned` is the pack, the worn slots and the bank now, so an item that a first pass took out still
 * counts in the second one. The materials and the extra items are those of an account that carries its banked quest items, and
 * `held` names each of these items, so that the bank pass withdraws it. `held` also keeps the rows of the login: Scorpion
 * Catcher asks for a cage only while it counts none.
 */
export function bankedStage(resume: QuestResume, stage: number, login: ItemCount, owned: readonly { readonly id: number; readonly count: number }[], varp?: ReadVarp): StageRows {
    const now = new Map<number, number>();
    for (const i of owned) now.set(i.id, (now.get(i.id) ?? 0) + i.count);
    const either = (id: number) => Math.max(login(id), now.get(id) ?? 0);
    const held = [...(resume.held?.(stage, login) ?? [])];
    held.push(...(resume.held?.(stage, either) ?? []).filter((id) => !held.includes(id)));
    const asks = (more?: number) => {
        const count = (id: number) => (id === more || held.includes(id) ? either(id) : login(id));
        return { spent: resume.spent?.(stage, count, varp) ?? [], extra: resume.extra?.(stage, count) ?? [] };
    };
    // A material that a stage counts is no quest item: at the Dig Site a rope in the pack tells that the other one is tied.
    const quest = (id: number) => { const was = asks(), rows = asks(id); return JSON.stringify(rows) !== JSON.stringify(was) && rows.spent.includes(id) === was.spent.includes(id); };
    // An item can count only beside another one (the bone key of Shilo Village), so the search ends when it finds no more.
    for (let id: number | undefined; (id = [...now.keys()].find((b) => !held.includes(b) && quest(b))) !== undefined;) held.push(id);
    return { ...asks(), held };
}

/** The items that a stage asks for only because the pack and the worn slots miss an item of `held`. */
export function lostItemAsks(resume: QuestResume, stage: number, login: ItemCount, varp?: ReadVarp): number[] {
    const held = resume.held?.(stage, login) ?? [], now = resume.spent?.(stage, login, varp) ?? [];
    return (resume.spent?.(stage, (id) => (held.includes(id) ? Infinity : login(id)), varp) ?? []).filter((id) => !now.includes(id));
}

/**
 * Whether the way to the bank used a stage item that the account held at the login. The prison door of Troll Stronghold
 * takes its key and opens the next stage (quest_troll.rs2:221-230), so the journal is read again before the script starts.
 */
export const stageItemUsed = (held: readonly number[], entry: (id: number) => number, now: (id: number) => number): boolean =>
    held.some((id) => entry(id) > 0 && now(id) === 0);

// The refusal text starts with "refused:": the supervisor ends the job on it and does not log in again
// (packages/practice/src/supervise.ts isNamedRefusal). An unknown quest point total does not refuse.
/**
 * The opener that the sweep takes before its prep, or undefined. Only a quest not started, whose prep leaves the
 * start for buys or gathers. A Knight's Sword sweep that stages at the squire after a Varrock pie walks Varrock ->
 * Falador -> Varrock for Reldo (plan-11 `walkTicks=1060` of `ticks=1145`). With nothing to fetch the sweep goes to the start.
 */
export function openerFirst(slug: string, state: QuestJournalState, prep: { readonly buys: number; readonly gathers: number }): QuestResume | undefined {
    const resume = QUEST_RESUME[slug];
    if (!resume?.opener || !resume.start?.(resume.opener.stage, () => 0) || state !== 'not started') return undefined;
    return prep.buys + prep.gathers > 0 ? resume : undefined;
}

const KNIFE = 946;
/**
 * A self-resuming quest that goes on where the account stands. Entrana's dungeon lets no weapon in, and its way out is
 * the magic door to the Wilderness: a bank pass costs the boat, the monk and the bronze axe of the zombies again.
 */
export function selfResumesHere(slug: string, state: QuestJournalState, here: { x: number; z: number }, held: (id: number) => number): boolean {
    return slug === 'zanaris' && state === 'started' && here.z > 9000 && here.x >= 2795 && here.x < 2900 && held(KNIFE) > 0;
}

export function questEntry(slug: string, name: string, state: QuestJournalState, questPoints?: number): QuestEntry {
    const qpNeed = QUEST_POINTS_REQUIRED[slug];
    if (qpNeed !== undefined && state === 'not started' && questPoints !== undefined && questPoints < qpNeed) {
        return { kind: 'refuse', reason: `refused: ${name} needs ${qpNeed} quest points, the account has ${questPoints}` };
    }
    if (state === 'complete') return { kind: 'refuse', reason: `refused: ${name} is complete` };
    if (SELF_RESUME.has(slug) || state === 'not started' || state === 'unknown') return { kind: 'run' };
    const resume = QUEST_RESUME[slug];
    if (resume) return { kind: 'resume', resume };
    return { kind: 'refuse', reason: `refused: ${name} journal is started and quest-${slug}.ts has no resume stage` };
}
