import {test,expect} from 'bun:test';
import {TOTEM_BUTTONS,TOTEM_REPLY_TICKS,crompertyTalkPlan,totemStartsAtKangai,totemTravel,onKaramja,TOTEM_FARE,surplusForSlots,TOTEM_PACK_SLOTS} from './tribal-totem-route';

test('Tribal Totem submits the shortest KURT sequence once and covers the server queue', () => {
    const dials = [0, 0, 0, 0];
    for (const button of TOTEM_BUTTONS.slice(0, -1)) {
        const dial = Math.floor((button - 47) / 2);
        dials[dial] = (dials[dial]! + (button % 2 ? 25 : 1)) % 26;
    }
    expect(dials).toEqual([10, 20, 17, 19]);
    expect(TOTEM_BUTTONS.at(-1)).toBe(57);
    expect(TOTEM_BUTTONS.length).toBe(1 + dials.reduce((n, x) => n + Math.min(x, 26 - x), 0));
    expect(TOTEM_REPLY_TICKS).toBe(Math.ceil((4 + TOTEM_BUTTONS.length) / 5));
});

test('Kangai Mau is skipped once the quest is started; an unread journal still tries him',()=>{
    expect(totemStartsAtKangai('not started')).toBe(true);
    expect(totemStartsAtKangai('unknown')).toBe(true);
    expect(totemStartsAtKangai('started')).toBe(false);
    expect(totemStartsAtKangai('complete')).toBe(false);
});
test('Brimhaven and Musa Point are Karamja; the Ardougne docks, Draynor and Lumbridge are the mainland',()=>{
    expect(onKaramja({x:2791,z:3182})).toBe(true);
    expect(onKaramja({x:2772,z:3225})).toBe(true);
    expect(onKaramja({x:2956,z:3146})).toBe(true);
    expect(onKaramja({x:2683,z:3271})).toBe(false);
    expect(onKaramja({x:3092,z:3242})).toBe(false);
    expect(onKaramja({x:3222,z:3218})).toBe(false);
});
test('from Karamja: teleport only with Plague City, Magic 51 and two of each rune, else the boat with two fares',()=>{
    const base={karamja:true,started:true,plagueCity:'complete' as const,magic:99,law:2,water:2,coins:30};
    expect(totemTravel(base)).toEqual({how:'teleport'});
    expect(totemTravel({...base,magic:51,coins:30})).toEqual({how:'teleport'});
    expect(totemTravel({...base,plagueCity:'not started',coins:60})).toEqual({how:'boat'});
    expect(totemTravel({...base,magic:50,coins:60})).toEqual({how:'boat'});
    // One rune of either type cannot cast the spell (magic_spells.dbrow:103 runesrequired waterrune 2, lawrune 2).
    expect(totemTravel({...base,law:1,coins:60})).toEqual({how:'boat'});
    expect(totemTravel({...base,water:1,coins:60})).toEqual({how:'boat'});
    expect(totemTravel({...base,law:0,coins:2*TOTEM_FARE-1})).toMatchObject({how:'missing'});
    expect(totemTravel({...base,coins:TOTEM_FARE-1})).toMatchObject({how:'missing'});
});
test('from the mainland: a started quest walks to the depot with one fare; a fresh one sails to Kangai first with three',()=>{
    const base={karamja:false,started:true,plagueCity:'not started' as const,magic:99,law:0,water:0,coins:30};
    expect(totemTravel(base)).toEqual({how:'walk'});
    expect(totemTravel({...base,coins:29})).toMatchObject({how:'missing'});
    expect(totemTravel({...base,started:false,coins:90})).toEqual({how:'sail-to-kangai'});
    expect(totemTravel({...base,started:false,coins:89})).toMatchObject({how:'missing'});
});

test('a full pack banks other items first, then food beyond eight, never coins or quest items; a pack with room banks nothing',()=>{
    const keep=new Set([1858,1857]);
    const full=[{id:995,count:30},...Array.from({length:20},()=>({id:385,count:1})),{id:1858,count:1},{id:1351,count:1},{id:590,count:1},...Array.from({length:4},()=>({id:379,count:1}))];
    expect(full.length).toBe(28);
    const plan=surplusForSlots(full,2,keep);
    expect(plan).toEqual([{id:1351,count:1},{id:590,count:1}]);
    const sharks=[{id:995,count:30},...Array.from({length:27},()=>({id:385,count:1}))];
    const p2=surplusForSlots(sharks,2,keep);
    expect(p2).toEqual([{id:385,count:1},{id:385,count:1}]);
    expect(surplusForSlots(sharks.slice(0,26),2,keep)).toEqual([]);
    // Food is kept down to eight: a pack of coins and 27 food frees at most 19 slots.
    expect(surplusForSlots(sharks,25,keep).length).toBe(19);
});

test('the pack keeps room for the 5 swordfish reward as well as the label and totem',()=>{
    // quest_totem.rs2 adds 5 unstackable swordfish after the totem leaves; overflow drops under the bot.
    expect(TOTEM_PACK_SLOTS).toBe(5);
    const keep=new Set([1858,1857]);
    // Route run 48216282627 seed 8: 25 of 28 slots held, so 2 of them must go to the bank.
    const s8=[{id:995,count:122},...Array.from({length:10},()=>({id:385,count:1})),...Array.from({length:14},(_,i)=>({id:1200+i,count:1}))];
    expect(s8.length).toBe(25);
    expect(surplusForSlots(s8,TOTEM_PACK_SLOTS,keep)).toEqual([{id:1200,count:1},{id:1201,count:1}]);
    // Seed 9 held 23 of 28 slots: 5 free, so nothing is banked.
    expect(surplusForSlots(s8.slice(0,23),TOTEM_PACK_SLOTS,keep)).toEqual([]);
});

test('Wizard Cromperty talk plan selects multi3:com_2 (2472) after Rune Mysteries Quest and multi2:com_2 (2462) before', () => {
    expect(crompertyTalkPlan('complete')).toEqual(['R', 2472, 'R', 'R', 'R', 2472, 'R', 'R', 2461, 'R', 'R']);
    expect(crompertyTalkPlan('not started')).toEqual(['R', 2462, 'R', 'R', 'R', 2472, 'R', 'R', 2461, 'R', 'R']);
    expect(crompertyTalkPlan('started')).toEqual(['R', 2462, 'R', 'R', 'R', 2472, 'R', 'R', 2461, 'R', 'R']);
    expect(crompertyTalkPlan('unknown')).toEqual([]);
});
