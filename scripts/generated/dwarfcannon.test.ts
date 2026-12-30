import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {talkApproach,cannonRunes,castsToCommander,dwarfcannonJournal,GIVE_RAILINGS,inShed,needsDwarfCannonTeleRunes,needsWorldRoute,railingCut,railingRefusal,railingsGiven,runeBankFor} from './dwarfcannon';

import { takeCannonSession } from './dwarfcannon';

test('Dwarf Cannon takes the sweep session once without replacing an explicit caller session', () => {
    let taken = 0;
    const handoff = { QUEST_SESSION: 'sweep', QUEST_SESSION_TAKEN: () => { taken++; } };
    expect(takeCannonSession('caller', handoff)).toBe('caller');
    expect(taken).toBe(0);
    expect(takeCannonSession(undefined, handoff)).toBe('sweep');
    expect(taken).toBe(1);
    expect(takeCannonSession(undefined, {})).toBeUndefined();
});

test('the commander pages that end the first talk, for a new and a resumed account', () => {
 // lawgof2.rs2: the first talk, and the later talk of an account that took the railings in an earlier run.
 expect(GIVE_RAILINGS.test('The Dwarf Commander gives you six railings.')).toBe(true);
 expect(GIVE_RAILINGS.test('Hello again traveller. How are you doing with those railings?')).toBe(true);
 expect(GIVE_RAILINGS.test('Hello traveller, I\'m pleased to see you.')).toBe(false);
});

test('the first commander talk is done when railings came, not only when 6 fit in the pack', () => {
 // Route chain seed 7 (run 50007666165): 4 free slots after Legends, 4 railings in the pack, 2 on the floor, 19 talks.
 expect(railingsGiven(0,4,false)).toBe(true);
 // A full pack takes no railing: the commander's page is the proof.
 expect(railingsGiven(0,0,true)).toBe(true);
 expect(railingsGiven(0,0,false)).toBe(false);
 expect(railingsGiven(2,2,false)).toBe(false);
});

test('a commander behind the shut gate is walked to; one with a route gets the click at once', () => {
 const home = {x: 2571, z: 3463};
 expect(talkApproach(undefined, home)).toEqual({...home, tol: 6});
 // Cut sweep 51797546247, seed 8: at 2572,3454 the commander is 9 tiles away and has no route.
 expect(talkApproach({reachable: false}, home)).toEqual({...home, tol: 1});
 expect(talkApproach({reachable: true}, home)).toBeUndefined();
 expect(talkApproach({}, home)).toBeUndefined();
});
test('a failed railing roll cuts a tenth of the base hitpoints, 1 to 3', () => {
 expect(railingCut(10)).toBe(1);
 expect(railingCut(5)).toBe(1);
 expect(railingCut(29)).toBe(2);
 expect(railingCut(97)).toBe(3);
});
test('the railing loop stops before a cut can kill an account with no meal', () => {
 // Packhorse: 10 hitpoints, one lobster, cut to death in 12 failed rolls.
 expect(railingRefusal(2,10,false)).toBe('low hp 2 of 10, no food');
 expect(railingRefusal(2,10,true)).toBeUndefined();
 expect(railingRefusal(3,10,false)).toBeUndefined();
 expect(railingRefusal(4,97,false)).toBe('low hp 4 of 97, no food');
});

test('a start far from the commander takes the teleport runes from the bank with the shortest detour', () => {
 const lawgof = {x: 2571, z: 3463};
 // Live IronKilt after Legends: the Camelot Teleport landing, 185 tiles from the commander, 29 from the Seers bank.
 expect(runeBankFor(2756, 3479, lawgof)).toEqual({x: 2726, z: 3492});
 // The Legends' Guild gate, where Legends ends: Ardougne North is 87 tiles out of the way, Seers 142.
 expect(runeBankFor(2728, 3346, lawgof)).toEqual({x: 2615, z: 3332});
 expect(runeBankFor(2600, 3300, lawgof)).toEqual({x: 2615, z: 3332});
 // Lumbridge: in Chebyshev tiles the Seers bank costs no detour.
 expect(runeBankFor(3222, 3218, lawgof)).toEqual({x: 2726, z: 3492});
 // Beside the commander (the preset start): no bank stop.
 expect(runeBankFor(2572, 3464, lawgof)).toBeUndefined();
 // North of the commander both banks are more than RUNE_BANK_DETOUR tiles out of the way.
 expect(runeBankFor(2600, 3600, lawgof)).toBeUndefined();
});

// The string literals of mcannon_journal.rs2 as the client receives them: colour tags and | line breaks included.
const JOURNAL=[...readFileSync(join(import.meta.dir,'../../vendor/rs-sdk/server/content/scripts/quests/quest_mcannon/scripts/mcannon_journal.rs2'),'utf8')
 .matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m=>m[1]!);
const page=(...parts:string[])=>parts.map(p=>{const hit=JOURNAL.find(l=>l.includes(p));if(hit===undefined)throw Error(`no literal with ${p}`);return hit;}).join('');

test('each %mcannon journal names its stage and whether the step of that stage is done', () => {
 const head='@str@I have spoken to the Commander, he recruited me|';
 const cases:[string[],number,boolean][]=[
  [['I can start this quest by speaking to'],0,false],
  [['@dbl@My first task is to'],1,false],
  [['@dbl@I should report back to the Commander'],1,true],
  [['The Commander has asked me to check up on his guards'],2,false],
  [['I should take them back to'],2,true],
  [['He sent me to find the'],3,false],
  [['Next I need to find the'],4,false],
  [['I have rescued the dwarf child'],5,false],
  [['asked me to @dre@fix the multicannon'],6,false],
  [["@str@I've fixed the broken multicannon"],8,false],
  [['find @dre@Nulodion the Cannon Engineer'],9,false],
  [["@str@I've spoken to Nulodion"],10,false],
  [['QUEST COMPLETE!'],11,false],
 ];
 for(const [parts,stage,done] of cases) expect([parts[0],dwarfcannonJournal(page(head,...parts))]).toEqual([parts[0],{stage,done}]);
 expect(dwarfcannonJournal('Dwarf Cannon')).toBeUndefined();
});

test('needsWorldRoute routes upstairs and cross-sea starts (s9 50686301666 Timfraku hut level 1 after tbwt) via goTo', () => {
 const ardyBank = { x: 2615, z: 3332 };
 const lawgof = { x: 2571, z: 3463 };
 // Exact s9 failure state after plan-63-qp-mid-late (sweep tbwt ends upstairs in Timfraku hut on Karamja).
 expect(needsWorldRoute({ worldX: 2778, worldZ: 3089, level: 1 }, ardyBank)).toBe(true);
 // Karamja ground floor to mainland bank or commander still crosses the sea.
 expect(needsWorldRoute({ worldX: 2782, worldZ: 3086, level: 0 }, ardyBank)).toBe(true);
 expect(needsWorldRoute({ worldX: 2782, worldZ: 3086, level: 0 }, lawgof)).toBe(true);
 // Mainland ground walks and Goblin cave walks stay on the fast walkPath corridor.
 expect(needsWorldRoute({ worldX: 2615, worldZ: 3332, level: 0 }, lawgof)).toBe(false);
 expect(needsWorldRoute({ worldX: 2620, worldZ: 9797, level: 0 }, { x: 2571, z: 9851 })).toBe(false);
});

test('the shed ends at its walls, so a run that goes on in Lumbridge does not open the door from inside', () => {
 const at=(worldX:number,worldZ:number,level=0)=>inShed({worldX,worldZ,level});
 expect([at(2576,3461),at(2580,3463)]).toEqual([true,true]);
 expect([at(2575,3461),at(3221,3218),at(2576,3464),at(2576,3461,1),inShed(undefined)]).toEqual([false,false,false,false,false]);
});

test('the cannon teleports to the commander only with runes to spare and from afar',()=>{
 expect(cannonRunes(false)).toEqual({law:2,air:8,water:1});
 const need=cannonRunes(true);
 expect(need).toEqual({law:5,air:8,water:3});
 // The Yanille bank after the Magic Guild lies 370 tiles from the commander, the Clock Tower 218.
 expect(castsToCommander({law:7,air:13,water:5},need,370)).toBe(true);
 expect(castsToCommander({law:7,air:13,water:5},need,218)).toBe(false);
 expect(castsToCommander({law:6,air:13,water:5},need,370)).toBe(false);
 expect(castsToCommander({law:7,air:13,water:4},need,370)).toBe(false);
 // A Camelot Teleport takes 5 air runes, and the way back from Nulodion needs 5 again.
 expect(castsToCommander({law:7,air:8,water:5},need,370)).toBe(false);
});

test('needsDwarfCannonTeleRunes requires 2 laws (Falador + Camelot), 8 airs, and 1 water', () => {
 expect(needsDwarfCannonTeleRunes({ law: 1, air: 8, water: 1 })).toBe(true);
 expect(needsDwarfCannonTeleRunes({ law: 2, air: 7, water: 1 })).toBe(true);
 expect(needsDwarfCannonTeleRunes({ law: 2, air: 8, water: 0 })).toBe(true);
 expect(needsDwarfCannonTeleRunes({ law: 2, air: 8, water: 1 })).toBe(false);
});
