import {test,expect,beforeAll} from 'bun:test';

test('the sweep uses the same generated filenames as direct quest dispatch', async () => {
    const { sweepScriptPath } = await import('../src/quest/sweep');
    const { resolveQuestScript } = await import('../src/quest/modes');
    for (const quest of ['dwarfcannon', 'waterfall', 'zanaris']) {
        expect(sweepScriptPath(quest).replaceAll('\\', '/').endsWith('/' + resolveQuestScript(quest))).toBe(true);
    }
});

function startTickPump(step: () => void): () => void {
    let active = true, handle: ReturnType<typeof setImmediate> | undefined;
    const run = () => { if (!active) return; step(); if (active) handle = setImmediate(run); };
    handle = setImmediate(run);
    return () => { active = false; if (handle) clearImmediate(handle); };
}

test('Paterdomus descends on the first open frame and requires the cellar landing',async()=>{
 const {northTrapdoor,eastTrapdoor,descendTrapdoor}=await import('../src/quest/paterdomus');
 for(const door of [northTrapdoor,eastTrapdoor]){
  for(const mode of ['closed','open','blocked','landed']){
   let tick=0,landed=mode==='landed',open=mode==='open';
   const sent:number[][]=[];
   const s={
    sdk:{getState:()=>({nearbyLocs:[
     {x:door.x+1,z:door.z,id:door.open},
     {x:door.x,z:door.z,id:open?door.open:door.closed},
    ]})},
    tick:()=>tick,
    onTick:(cb:()=>void)=>{
     let active=true;
     const next=()=>{
      if(!active)return;
      tick++;
      if(mode!=='blocked'){
       if(sent.at(-1)?.[1]===door.open)landed=true;
       else if(tick>=2)open=true;
      }
      cb();if(active)queueMicrotask(next);
     };
     queueMicrotask(next);return ()=>{active=false;};
    },
    direct:async(a:{locId:number})=>{sent.push([tick,a.locId]);},
   };
   expect(await descendTrapdoor(s as any,door,()=>landed,2)).toBe(mode!=='blocked');
   expect(sent).toEqual(mode==='closed'?[[0,door.closed],[2,door.open]]:mode==='open'?[[0,door.open]]:
    mode==='landed'?[]:[[0,door.closed],[12,door.closed]]);
  }
 }
});

test('Sir Amik upstairs can fund the next row in Falador while the Grand Tree keeps its own bank',async()=>{
 const {nearestBanks}=await import('../src/quest/sweep-plan');
 for (const level of [1,2]) expect(nearestBanks({x:2959,z:3338,level})[0]).toMatchObject({x:2947,z:3368,level:0});
 expect(nearestBanks({x:2480,z:3487,level:1})[0]).toMatchObject({x:2448,z:3482,level:1});
});
import {heckelDustNeed,groundShopNeeds,fetchHeckelDust,heckelIO,type HeckelIO} from '../src/quest/sweep';
import {returnToAmik,finishBlackKnight,type AmikIO} from '../src/quest/sweep';
import {scorpionBarcrawlNeeds,scorpionEntryRefusal} from '../src/quest/sweep';
import {establishBarcrawlGate} from '../../../scripts/generated/quest-barcrawl';
import {clickDialoguePage} from '../../../scripts/generated/quest-lib';
import {catchScorpion} from '../../../scripts/generated/quest-scorpion';
import {questScriptId,QUEST_KEEP,keepsItem} from '../src/quest/sweep';
import {resolve} from 'node:path';
import type {Account} from '../../core/src/world';
import {loadTravel} from '../../core/src/travel';

test('bank candidates include a permitted spell landing before maze-bound nearby banks',async()=>{
 const {nearestBanks}=await import('../src/quest/sweep');
 const entry={x:2525,z:3162,level:0},actor:Account={skills:{attack:99,strength:99,defence:99,hitpoints:99,ranged:99,prayer:99,magic:99,agility:1},
  coins:82904,varps:{treequest:0},items:['coins','lawrune','airrune','waterrune'],counts:{coins:82904,lawrune:1,airrune:4,waterrune:2}};
 expect(nearestBanks(entry,actor,loadTravel())[0]).toMatchObject({x:2947,z:3368,level:0});
 // Without an actor the nearest open bank of knowledge/banks.json is Castle Wars.
 expect(nearestBanks(entry)[0]).toMatchObject({x:2443,z:3083,level:0});
 for(const unavailable of [
  {...actor,skills:{...actor.skills,magic:1}},
  {...actor,counts:{...actor.counts,lawrune:0}},
  {...actor,counts:{...actor.counts,airrune:2}},
 ])expect(nearestBanks(entry,unavailable,loadTravel())[0]).toEqual(nearestBanks(entry)[0]);
 // An explicit empty graph provides no spell route, even when the carried kit could cast one elsewhere.
 expect(nearestBanks(entry,actor,[])[0]).toEqual(nearestBanks(entry)[0]);
});

test('bank candidate ranking does not treat a fixed-source transport as a global spell',async()=>{
 const {nearestBanks}=await import('../src/quest/sweep');
 const entry={x:2525,z:3162,level:0},actor:Account={skills:{magic:99},varps:{},items:['lawrune','airrune','waterrune'],counts:{lawrune:1,airrune:4,waterrune:2}};
 const falador=loadTravel().find(t=>t.kind==='spell'&&t.name==='Falador teleport')!;
 expect(falador).toBeDefined();
 expect(nearestBanks(entry,actor,[{...falador,from:{x:3000,z:3000,level:0}}])[0]).toEqual(nearestBanks(entry)[0]);
});

test('the Barcrawl script starts under the name the sweep gives it',()=>{
 const file=resolve(import.meta.dir,'../../../scripts/generated','quest-barcrawl.ts');
 expect(questScriptId(file)).toBe('quest-barcrawl');
 expect(questScriptId('scripts/generated/quest-barcrawl.ts')).toBe('quest-barcrawl');
 const guard=/QUEST_SCRIPT_ID === '([^']+)'\) await main\(\)/.exec(readFileSync(file,'utf8'));
 expect(guard?.[1]).toBe(questScriptId(file));
});

test('a named dialogue choice is page-bound while a continue keeps the implicit index',async()=>{
 const calls:(string|RegExp)[]=[];
 const sdk={
  clickDialogByText:async(pattern:string|RegExp)=>{calls.push(pattern);return{success:true};},
  sendClickDialog:async(index:number)=>{calls.push(`continue:${index}`);return{success:true};},
 };
 const option={index:2,text:'I need to locate some scorpions.'};
 expect(await clickDialoguePage(sdk,option)).toEqual({success:true});
 expect(await clickDialoguePage(sdk)).toEqual({success:true});
 expect(calls).toHaveLength(2);
 expect(calls[0]).toBeInstanceOf(RegExp);
 expect((calls[0] as RegExp).test(option.text)).toBe(true);
 expect((calls[0] as RegExp).test('I need to locate some scorpions!')).toBe(false);
 expect(calls[1]).toBe('continue:0');
});

test('a refused named dialogue choice stays refused for the quest owner to fail clearly',async()=>{
 const sdk={
  clickDialogByText:async()=>({success:false,message:'visible option was not on the current page'}),
  sendClickDialog:async()=>({success:true}),
 };
 expect(await clickDialoguePage(sdk,{text:'I need to locate some scorpions.'})).toEqual({success:false,message:'visible option was not on the current page'});
});

test('Scorpion stages and establishes a missing Barcrawl gate before the outpost',async()=>{
 const base=needs(presetFor('scorpion'),false,'scorpion');
 expect([...scorpionBarcrawlNeeds(base,2)]).toEqual([...base]);
 expect([...scorpionBarcrawlNeeds(base,0)]).toEqual([[995,268],[563,3],[556,11],[555,1],[554,1]]);
 expect([...scorpionBarcrawlNeeds(base,undefined)]).toEqual([[995,268],[563,3],[556,11],[555,1],[554,1]]);
 // The gate is the only sign of the Barcrawl state: the server does not send %barcrawl to the client.
 let gate=0,runs=0,tries=0;
 const tryGate=async()=>{tries++;return gate===2;};
 await establishBarcrawlGate(tryGate,async()=>{runs++;gate=2;});
 expect({gate,runs,tries}).toEqual({gate:2,runs:1,tries:2});
 await establishBarcrawlGate(tryGate,async()=>{runs++;});
 expect({runs,tries}).toEqual({runs:1,tries:3});
 gate=0;
 await expect(establishBarcrawlGate(tryGate,async()=>{})).rejects.toThrow('Barcrawl gate shut after the Barcrawl');
});

test('Nature Spirit does without the wolfbane dagger 2952; another quest still needs a preset 2952',()=>{
 const preset=presetFor('druidspirit');
 expect((preset.inventory??[]).some(i=>i.id===2952)).toBe(true);
 const need=needs(preset,false,'druidspirit'),food=needs(preset,true,'druidspirit');
 expect(need.has(2952)).toBe(false);
 expect(food.has(2952)).toBe(false);
 // A bank without the dagger leaves nothing missing for it.
 const bank=[{id:995,count:100000}];
 expect(plan(need,[],bank).missing.some(m=>m.id===2952)).toBe(false);
 // The other preset rows stay: only 2952 leaves the list.
 const all=needs(preset,false,'');
 expect(all.get(2952)).toBe(1);
 expect([...need]).toEqual([...all].filter(([id])=>id!==2952));
 // The dagger is kept and withdrawn when the bank holds it.
 expect(QUEST_KEEP.druidspirit).toContain(2952);
 expect(QUEST_KEEP.tbwt).toEqual([3125, 3127]);
 expect(keepsItem('druidspirit',2952,()=>true)).toBe(true);
 expect(keepsItem('priest',2952,()=>true)).toBe(false);
 expect(keepsItem('tbwt',3150,()=>false)).toBe(false);
 // Another quest with 2952 in its preset still needs it, and its list is unchanged.
 const other={...preset,inventory:[...(preset.inventory??[])]};
 expect(needs(other,false,'priest').get(2952)).toBe(1);
 expect(plan(needs(other,false,'priest'),[],bank).missing).toContainEqual({id:2952,count:1});
 expect([...needs(presetFor('scorpion'),false,'scorpion')]).toEqual([...needs(presetFor('scorpion'),false,'')]);
});

test('Waterfall requires its pillar runes and no coins; the lobsters stay optional food',()=>{
 const base=needs(presetFor('waterfall'),false,'waterfall');
 expect(base.get(556)).toBe(6);
 expect(base.get(557)).toBe(6);
 expect(base.get(555)).toBe(6);
 expect(base.get(954)).toBe(1);
 expect(base.has(995)).toBe(false);
 expect(base.has(379)).toBe(false);
 expect(needs(presetFor('waterfall'),true,'waterfall').get(379)).toBeGreaterThan(0);
});

test('Fight Arena takes the 5 coins of the Khali brew, not the preset\'s 20',()=>{
 expect(presetFor('arena').coins).toBe(5);
 expect(needs(presetFor('arena'),false,'arena').get(995)).toBe(5);
});

test('Family Crest stages its 2 antipoisons 2446; another quest leaves 2446 out',()=>{
 const preset=presetFor('crest');
 expect((preset.inventory??[]).filter(i=>i.id===2446).length).toBe(2);
 const crest=new Map([...needs(preset,false,'crest'),...needs(preset,true,'crest')]);
 expect(crest.get(2446)).toBe(2);
 const other=new Map([...needs(preset,false,''),...needs(preset,true,'')]);
 expect(other.has(2446)).toBe(false);
});

test('a completed Scorpion journal refuses before staging while client varp 76 stays at its untransmitted default',()=>{
 // A completed account shows the journal "complete" while client var[76] stays 0; a varp-100 test lets it stage coins and runes.
 expect(scorpionEntryRefusal('complete',0)).toBe('invalid entry: Scorpion Catcher is complete');
 expect(scorpionEntryRefusal('complete',undefined)).toBe('invalid entry: Scorpion Catcher is complete');
 expect(scorpionEntryRefusal('not started',6)).toBe('invalid entry: Scorpion Catcher is complete');
 expect(scorpionEntryRefusal('unknown',0)).toBe('invalid entry: Scorpion Catcher journal state unavailable');
 for(const journal of ['not started','started'])expect(scorpionEntryRefusal(journal,0)).toBeNull();
 expect(scorpionEntryRefusal('started',100)).toBeNull();
 const source=readFileSync(new URL('../src/quest/sweep.ts',import.meta.url),'utf8');
 const refused=source.indexOf('if (refusal) return fail(refusal);'),staged=source.indexOf('base = scorpionBarcrawlNeeds(base, state, signed);');
 expect(refused).toBeGreaterThan(0);expect(staged).toBeGreaterThan(refused);
 expect(source).not.toContain('var?.[76]===100');
});

function scorpionCatchFixture() {
 let held=458,doorOpen=true;
 let target:{id:number;index:number;x:number;z:number;distance:number;reachable?:boolean}={id:387,index:532,x:3059,z:3486,distance:1,reachable:false};
 const calls:string[]=[],milestones:string[]=[];
 const io:Parameters<typeof catchScorpion>[0]={
  st:()=>({nearbyNpcs:[target]}) as ReturnType<Parameters<typeof catchScorpion>[0]['st']>,
  has:id=>id===held,
  waitUntil:async(ok)=>ok(),waitTicks:async()=>{},
  walk:async()=>{calls.push('walk');},
  dash:async(label,x,z,tol)=>{calls.push(`dash ${x},${z} tol=${tol}`);target={...target,distance:2};},
  step:async(label,send,ok,ticks=20,tries=3)=>{for(let i=0;i<tries&&!ok();i++)await send();if(!ok())throw Error(`step ${label}`);},
  useOnNpc:async(c,n)=>{calls.push(`cage ${c} npc=${n.index}`);if(n.reachable!==false)held=463;return{success:true};},
  milestone:label=>{milestones.push(String(label));},
  findLoc:pred=>{const d={id:doorOpen?1531:1530,x:3058,z:doorOpen?3486:3485,optionsWithIndex:[{text:doorOpen?'Close':'Open',opIndex:1}]};return pred(d)?d:undefined;},
  opIndex:()=>1,
  opLoc:async()=>{calls.push('close bedroom');doorOpen=false;target={...target,index:533,reachable:true};return{success:true};},
 };
 return{io,calls,milestones,target:()=>target};
}

test('Scorpion C enters the bedroom and releases the open-door pocket before a fresh cage action',async()=>{
 // At 3059,3486 the east/south walls, table north and rotated door west enclose C.
 const f=scorpionCatchFixture();
 await catchScorpion(f.io,'c',{x:3058,z:3488});
 expect(f.calls).toEqual(['dash 3058,3488 tol=0','close bedroom','cage 458 npc=533']);
 expect(f.milestones).toEqual(['scorpion c']);
});

test('Scorpion C refuses a persistently unreachable target within the catch bound without a cage action',async()=>{
 const f=scorpionCatchFixture();
 f.io.opLoc=async()=>{f.calls.push('close refused');return{success:false};};
 await expect(catchScorpion(f.io,'c',{x:3058,z:3488})).rejects.toThrow('step');
 expect(f.calls.some(c=>c.startsWith('dash '))).toBe(true);
 expect(f.calls.some(c=>c.startsWith('cage '))).toBe(false);
 expect(f.calls.length).toBeLessThanOrEqual(30);
 expect(f.milestones).toEqual([]);
});

test('Scorpion C keeps a reachable target and requires the cage transformation',async()=>{
 const f=scorpionCatchFixture();f.target().reachable=true;
 await catchScorpion(f.io,'c',{x:3058,z:3488});
 expect(f.calls).toEqual(['cage 458 npc=532']);
 const refused=scorpionCatchFixture();refused.target().reachable=true;
 refused.io.useOnNpc=async()=>({success:true});
 await expect(catchScorpion(refused.io,'c',{x:3058,z:3488})).rejects.toThrow('step catch c');
 expect(refused.milestones).toEqual([]);
});

test('Scorpion C reobserves a moving target after arrival without closing an unneeded door',async()=>{
 const f=scorpionCatchFixture();
 f.io.dash=async()=>{f.calls.push('arrived');Object.assign(f.target(),{index:534,x:3057,z:3488,reachable:true});};
 await catchScorpion(f.io,'c',{x:3058,z:3488});
 expect(f.calls).toEqual(['arrived','cage 458 npc=534']);
});

test('Scorpion C propagates a failed approach and bounds an unresolved target without changing the door',async()=>{
 const failed=scorpionCatchFixture();failed.io.dash=async()=>{throw Error('aisle arrival unobserved');};
 await expect(catchScorpion(failed.io,'c',{x:3058,z:3488})).rejects.toThrow('aisle arrival unobserved');
 expect(failed.calls).toEqual([]);expect(failed.milestones).toEqual([]);
 const blocked=scorpionCatchFixture();blocked.io.findLoc=()=>undefined;
 await expect(catchScorpion(blocked.io,'c',{x:3058,z:3488})).rejects.toThrow('step catch c');
 expect(blocked.calls).toEqual(Array(5).fill('dash 3058,3488 tol=0'));
 expect(blocked.milestones).toEqual([]);
});

test('Scorpion C preserves unknown reachability for SDK observations without that field',async()=>{
 const f=scorpionCatchFixture();f.target().reachable=undefined;
 await catchScorpion(f.io,'c',{x:3058,z:3488});
 expect(f.calls).toEqual(['cage 458 npc=532']);
 expect(f.milestones).toEqual(['scorpion c']);
});

test('only a started Black Knight journal selects the Amik return',()=>{
 expect(returnToAmik('blackknight','started',3)).toBe(true);
 for(const stage of [1,2,undefined])expect(returnToAmik('blackknight','started',stage)).toBe(false);
 for(const state of ['not started','unknown','complete'])expect(returnToAmik('blackknight',state,3)).toBe(false);
 expect(returnToAmik('priest','started',3)).toBe(false);
});

test('Amik return observes travel, both stairs and completion, or quotes his refusal',async()=>{
 let pos={x:3016,z:3512,level:0},done=false,finish=true;
 const calls:unknown[]=[];
 const io:AmikIO={pos:()=>pos,travel:async to=>{calls.push(to);pos=to;return{ok:true};},
  climb:async(loc,level)=>{calls.push(loc);pos={x:loc.x,z:loc.z,level};return true;},
  talk:async()=>{done=finish;return "I haven't managed to find what the secret weapon is yet.";},complete:()=>done};
 expect(await finishBlackKnight(io)).toEqual({ok:true});
 expect(calls).toEqual([{x:2955,z:3337,level:0},{id:1738,x:2954,z:3338},{id:1738,x:2960,z:3338}]);
 finish=false;
 expect(await finishBlackKnight(io)).toEqual({ok:false,detail:'Sir Amik did not complete quest; observed dialogue: "I haven\'t managed to find what the secret weapon is yet."'});
 io.climb=async()=>true;
 expect(await finishBlackKnight(io)).toMatchObject({ok:false,detail:expect.stringContaining('2954,3338 to level 1 unobserved')});
});

test('Black Knight saved proof requires three QP, 2500 coins, retained assets and logout',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:3016,z:3512,level:0},vars:{130:3,101:12},
  inventories:{93:[{id:995,slot:0,count:490},{id:433,slot:1,count:1}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?10:1}))};
 const after=structuredClone(before);after.position={x:2960,z:3336,level:2};after.vars[130]=4;after.vars[101]=15;
 after.inventories[93]![0]!.count+=2500;
 const log='START 3016 3512 0\nQUEST_SWEEP_FLAG {"name":"Black Knight\'s Fortress","state":"complete"}\nLOGOUT logged-out\nRESULT ok quest-sweep blackknight quest complete qp=3\n';
 const verify=(text=log)=>questSweepChecks('blackknight-finish',before,after,text,{id:'blackknight-finish',exit:0,timedOut:false,saveMatched:true,seconds:1});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 after.vars[130]=3;expect(verify()).toMatchObject({quest:false});after.vars[130]=4;
 after.vars[101]=14;expect(verify()).toMatchObject({quest:false});after.vars[101]=15;
 after.inventories[93]![0]!.count--;expect(verify()).toMatchObject({assets:false,reward:false});after.inventories[93]![0]!.count++;
 after.inventories[93]![1]!.count=0;expect(verify().assets).toBe(false);after.inventories[93]![1]!.count=1;
 expect(verify(log.replace('LOGOUT logged-out','')).logout).toBe(false);
 expect(verify(log+'MILESTONE amik 1\n')).toMatchObject({skipped:false});
});

test('Heckel stages the southern gate, observes the north side, and names a failed gate leg',async()=>{
 let pos={x:2615,z:3332,level:0},gateFail=false,gateMoves=true;
 const calls:string[]=[];
 const io:HeckelIO={pos:()=>pos,held:()=>0,coins:()=>106,
  travel:async to=>{calls.push(`travel ${to.x},${to.z},${to.level}`);pos=to;return{ok:true};},
  gate:async()=>{calls.push('gate');if(gateFail)throw Error('Femi unresolved');if(gateMoves)pos={x:2461,z:3385,level:0};},
  walk:async()=>({ok:false}),climb:async()=>{},open:async()=>false,row:()=>undefined,buy:async()=>{},close:async()=>{},wait:async ok=>ok(),stock:async()=>false};
 await fetchHeckelDust(io);
 expect(calls).toEqual(['travel 2461,3382,0','gate','travel 2493,3488,0']);
 calls.length=0;pos={x:2493,z:3488,level:0};await fetchHeckelDust(io);
 expect(calls).toEqual(['travel 2493,3488,0']);
 calls.length=0;pos={x:2615,z:3332,level:0};gateFail=true;
 expect(await fetchHeckelDust(io)).toMatchObject({ok:false,detail:expect.stringContaining('gate leg 2461,3382,0 -> 2461,3385,0 failed: Error: Femi unresolved')});
 expect(calls).toEqual(['travel 2461,3382,0','gate']);
 gateFail=false;gateMoves=false;pos={x:2615,z:3332,level:0};
 expect(await fetchHeckelDust(io)).toMatchObject({ok:false,detail:expect.stringContaining('north arrival unobserved')});
});

// An account already upstairs at Heckel Funch's counter (2493,3488,1) buys there with no gate, ground or ladder leg.
test('Heckel dust from his own counter upstairs takes no gate, ground or ladder leg',async()=>{
 let pos={x:2492,z:3488,level:1},held=0,coins=106;
 const calls:string[]=[];
 const io:HeckelIO={pos:()=>pos,held:()=>held,coins:()=>coins,
  gate:async()=>{calls.push('gate');},
  travel:async to=>{calls.push(`travel ${to.x},${to.z},${to.level}`);pos=to;return{ok:true};},
  walk:async to=>{calls.push(`walk ${to.x},${to.z},${to.level}`);pos={...to};return{ok:true};},
  climb:async up=>{calls.push(up?'up':'down');pos={x:2466,z:3494,level:up?1:0};},
  open:async()=>true,row:()=>({id:1975,count:5}),
  buy:async()=>{held++;coins-=2;},close:async()=>{},wait:async ok=>ok(),stock:async()=>true};
 expect(await fetchHeckelDust(io)).toEqual({ok:true});
 expect(calls).toEqual(['walk 2493,3488,1','walk 2466,3494,1','down']);
 expect(held).toBe(1);
});
import {readFileSync} from 'node:fs';
import {leaveToManorTrip,plan,mealPlan,walkFar,needs,nearestBank,presetFor,leaveStronghold,leaveFortress,walkCorridor,KARAMJA,gatherPlan,MILK,BUCKET,generalStores,sweep,fetchManorFishFood,manorFoodNeed,manorPoisonNeed,reserveInputSlots,FOOD,type ManorIO} from '../src/quest/sweep';
import {spawnsByDistance} from '../../core/src/spawn-index';

import {questDefinitions} from '../../core/src/quest-status';
import {BotSDK} from '../../../vendor/rs-sdk/sdk';
import {equipment,questSweepChecks} from '../../practice/src/quest-sweep-proof';
import type {Session} from '../../core/src/inprocess';
import type {PathDeps,PathPoint,PathResult} from '../../core/src/walk';
import type {Tile} from '../../core/src/world';
import {reachStart} from '../src/quest/sweep';
import {findLongPath,initPathfinding} from '../../../vendor/rs-sdk/sdk/pathfinding';
// The one-time collision load takes 31 s under the 12-process gate; keep it out of each route test's own timeout.
beforeAll(()=>initPathfinding(),120000);
import {returnFishingContestTrophy} from '../src/quest/helpers';
import {downward} from '../src/quest/sweep';
import {teleportRefusal} from '../../../scripts/generated/quest-lib';
import {vampireOpening} from '../../../scripts/generated/quest-vampire';
import {totemJournalStage,readTotemStage,totemBoat,completeTotem} from '../../../scripts/generated/quest-totem';
import {componentId} from '../../core/src/logout';
import {questGatherPlan,shopPlan} from '../src/quest/sweep';
import {creditFilledInputs,creditSpawnInputs,fireMeleeWeapon} from '../src/quest/sweep-plan';

test('Draynor repacks instant meals before cakes, leaves two slots and handles no Gianne stock', async () => {
 const {dragonSailingMeals}=await import('../src/quest/sweep-plan');
 const bank=[{id:1891,count:15},{id:2219,count:2},{id:2227,count:3},{id:2235,count:1}];
 expect(dragonSailingMeals(bank,4)).toEqual([{id:2235,amount:1},{id:2219,amount:2},{id:2227,amount:3},{id:1891,amount:15}]);
 expect(dragonSailingMeals(bank,19).at(-1)).toEqual({id:1891,amount:1});
 expect(dragonSailingMeals([{id:1891,count:15}],6)).toEqual([{id:1891,amount:15}]);
 expect(dragonSailingMeals(bank,26)).toEqual([]);
});

test('Draynor fills the slots no gnome meal or cake takes with the best cooked fish', async () => {
 const {dragonSailingMeals}=await import('../src/quest/sweep-plan');
 // The fish rows bank salmon (329) and trout (333) before Dragon Slayer in the next order.
 expect(dragonSailingMeals([{id:333,count:318},{id:329,count:193}],4)).toEqual([{id:329,amount:22}]);
 expect(dragonSailingMeals([{id:333,count:318},{id:329,count:10}],4)).toEqual([{id:329,amount:10},{id:333,amount:12}]);
 expect(dragonSailingMeals([{id:1891,count:15},{id:329,count:193}],4)).toEqual([{id:1891,amount:15},{id:329,amount:7}]);
});

test('the sail to Elvarg uses each slot: spare runes and coins stay in the bank, and two meals are eaten on the walk', async () => {
 const {dragonSailingMeals,dragonSpareItems,dragonWalkMeals}=await import('../src/quest/sweep-plan');
 const rune=(id:number,count:number)=>({id,count});
 // The pack at the Draynor bank in hosted run 52699455071 seed 12, with 77 of 99 Hitpoints: it sailed with 14 salmon.
 const pack=[rune(995,280),rune(563,2),rune(556,6),rune(557,1),rune(555,1),rune(2235,1),...Array.from({length:6},()=>rune(329,1))];
 const spare=dragonSpareItems({magic:70,pack,dyes:false}),left=pack.filter(i=>!spare.includes(i.id));
 expect(left.map(i=>i.id)).toEqual([563,556,2235,329,329,329,329,329,329]);
 expect(dragonSailingMeals([{id:329,count:33}],pack.length)).toEqual([{id:329,amount:14}]);
 expect(dragonWalkMeals(99-77,9)).toBe(2);
 expect(dragonSailingMeals([{id:329,count:33}],left.length,2)).toEqual([{id:329,amount:19}]);
 expect(dragonWalkMeals(99-92,9)).toBe(0);
 expect(dragonWalkMeals(60,9)).toBe(2);
 // Without a Camelot Teleport the runes are the way out of the lair, and a dye stop pays with the coins.
 expect(dragonSpareItems({magic:44,pack,dyes:true})).toEqual([]);
 expect(dragonSpareItems({magic:70,pack:[rune(563,1),rune(556,3)],dyes:true})).toEqual([]);
});

test('the second look at the Draynor bank asks only for the meals and runes that did not come', async () => {
 const {sailingShort}=await import('../src/quest/sweep-plan');
 const want=[{id:556,amount:2},{id:1891,amount:15},{id:329,amount:7}],before=[{id:556,count:3},{id:329,count:1}];
 const loaves=(n:number)=>Array.from({length:n},()=>({id:1891,count:1})),fish=(n:number)=>Array.from({length:n},()=>({id:329,count:1}));
 expect(sailingShort(want,before,[{id:556,count:5},...loaves(15),...fish(8)],[])).toEqual([]);
 expect(sailingShort(want,before,[{id:556,count:5},...loaves(10),...fish(1)],[{id:1891,count:9},{id:329,count:4}])).toEqual([{id:1891,amount:5},{id:329,amount:4}]);
 // An item that the bank does not hold would refuse the whole withdrawal (bank-trip.ts withdrawBatchFast).
 expect(sailingShort([{id:1891,amount:15},{id:329,amount:7}],[],[],[{id:329,count:22}])).toEqual([{id:329,amount:7}]);
});

test('Draynor gives the Camelot Teleport runes of the lair exit when the other meals keep the sailing floor', async () => {
 const {dragonExitRunes}=await import('../src/quest/sweep-plan');
 const healOf=(items:readonly {id:number;count:number}[])=>items.reduce((n,i)=>n+(i.id===329?9:0)*i.count,0);
 const runes=[{id:563,count:20},{id:556,count:100}],pack=Array.from({length:6},(_,i)=>({id:9000+i,count:1}));
 const o={magic:64,bank:[...runes,{id:329,count:193}],pack,hp:99,floor:260,healOf};
 expect(dragonExitRunes(o)).toEqual([{id:563,amount:1},{id:556,amount:5}]);
 expect(dragonExitRunes({...o,pack:[...pack,{id:556,count:3}]})).toEqual([{id:563,amount:1},{id:556,amount:2}]);
 expect(dragonExitRunes({...o,pack:[{id:563,count:1},{id:556,count:9}]})).toEqual([]);
 expect(dragonExitRunes({...o,magic:44})).toEqual([]);
 expect(dragonExitRunes({...o,bank:[{id:556,count:100},{id:329,count:193}]})).toEqual([]);
 // 26 - 6 - 2 = 18 salmon leave 99 + 162 = 261, and one more occupied slot leaves 252.
 expect(dragonExitRunes({...o,pack:[...pack,{id:9100,count:1}]})).toEqual([]);
});

test('Dragon Slayer reserves the extra cakes for Draynor and leaves the early quest slots open', async () => {
 const {dragonCakeDeposit,DRAGON_CAKES,DRAGON_CAKE_RESERVE}=await import('../src/quest/sweep-plan');
 const pack=Array.from({length:DRAGON_CAKES},()=>({id:1891,count:1}));
 expect(dragonCakeDeposit('dragon',pack)).toBe(DRAGON_CAKE_RESERVE);
 expect(pack.length-dragonCakeDeposit('dragon',pack)).toBe(9);
 expect(dragonCakeDeposit('dragon',pack.slice(0,9))).toBe(0);
 expect(dragonCakeDeposit('hero',pack)).toBe(0);
});

test('resuming pie supplies credits two packed buckets once and preserves the third bucket request',()=>{
 const bucket={id:1925,count:3,how:'spawn' as const};
 const have=[{id:1925,count:2}];
 const reduced=creditSpawnInputs([bucket,bucket],new Map([[2325,1]]),have);
 expect(reduced.remaining).toEqual([{...bucket,count:1},bucket]);
 expect(reduced.keep.has(1925)).toBe(true);
 expect(reduced.withdraw).toEqual([]);
 expect(creditSpawnInputs([bucket],new Map([[1925,5]]),have).remaining).toEqual([bucket]);
 expect(creditSpawnInputs([bucket],new Map(),[{id:1925,count:3}]).remaining).toEqual([]);
});

test('a held vial of water leaves out its fill step and the empty vial',()=>{
 const kill={id:207,count:1,how:'kill' as const},fill={id:227,count:1,how:'use' as const},vial={id:229,count:1,how:'spawn' as const};
 const need=new Map([[99,1]]);
 // The empty vial comes from a ground spawn, or from a shop (still).
 const packed=creditFilledInputs({gathers:[kill,vial,fill],still:[]},need,[{id:227,count:1}]);
 expect(packed.gathers).toEqual([kill]);
 expect([...packed.keep]).toEqual([227]);
 expect(packed.withdraw).toEqual([]);
 const banked=creditFilledInputs({gathers:[kill,fill],still:[{id:229,count:1}]},need,[],[{id:227,count:2}]);
 expect(banked).toMatchObject({gathers:[kill],still:[],withdraw:[{id:227,count:1}]});
 // Nothing held, a vial the quest itself asks for, and one the quest already withdraws all keep the fill step.
 expect(creditFilledInputs({gathers:[kill,vial,fill],still:[]},need,[]).gathers).toEqual([kill,vial,fill]);
 expect(creditFilledInputs({gathers:[vial,fill],still:[]},new Map([[227,1]]),[{id:227,count:1}]).gathers).toEqual([vial,fill]);
 expect(creditFilledInputs({gathers:[vial,fill],still:[]},need,[],[{id:227,count:1}],[{id:227,count:1}]).gathers).toEqual([vial,fill]);
 // One of two held: one fill and one empty vial stay.
 expect(creditFilledInputs({gathers:[{...vial,count:2},{...fill,count:2}],still:[]},need,[{id:227,count:1}]).gathers).toEqual([vial,fill]);
});

test('open-bank creditSpawnInputs withdraws banked nested spawn inputs once without double-spending questWithdraw',()=>{
 const bucket={id:1925,count:1,how:'spawn' as const};
 const repellent={id:28,count:1,how:'spawn' as const};
 const clay={id:434,count:1,how:'mine' as const};
 // Dragon Slayer / Troll Romance: banked Bucket (1925) and Insect repellent (28) skip ground-spawn detours.
 const banked=creditSpawnInputs([clay,bucket,repellent],new Map([[1791,1],[30,1]]),[],[{id:1925,count:11},{id:28,count:1}],[]);
 expect(banked.remaining).toEqual([clay]);
 expect(banked.withdraw).toEqual([{id:1925,count:1},{id:28,count:1}]);
 expect(banked.keep.has(1925)).toBe(true);
 expect(banked.keep.has(28)).toBe(true);
 // Respects items already reserved in questWithdraw and combines pack + bank cleanly.
 const tight=creditSpawnInputs([{id:1925,count:3,how:'spawn' as const},{id:1925,count:2,how:'spawn' as const}],new Map([[1791,1]]),[{id:1925,count:1}],[{id:1925,count:3}],[{id:1925,count:1}]);
 expect(tight.remaining).toEqual([{id:1925,count:2,how:'spawn'}]);
 expect(tight.withdraw).toEqual([{id:1925,count:2}]);
 // Prince Ali Rescue's onions and clay, held or banked, are not picked and mined again for the dye and the soft clay.
 const onions={id:1957,count:2,how:'pick' as const},dye={id:1765,count:1,how:'npc' as const};
 const held=creditSpawnInputs([onions,dye,clay],new Map([[1765,1],[1761,1]]),[{id:1957,count:2}],[{id:434,count:1}],[]);
 expect(held.remaining).toEqual([dye]);
 expect([...held.keep]).toEqual([1957,434]);
 expect(held.withdraw).toEqual([{id:434,count:1}]);
 // Top-level quest needs are still untouched even when banked.
 expect(creditSpawnInputs([bucket],new Map([[1925,1]]),[],[{id:1925,count:5}],[]).withdraw).toEqual([]);
});
import {nearestSeller,sellersByDistance} from '../../core/src/shop-index';
import {hasJulietMessage,rjJournalStage,readRjStage} from '../../../scripts/generated/quest-rj';
import {wornKitPlan,wearQuestKit} from '../src/quest/sweep';

test('ball stages required gloves through bank or shop, selects only owned scimitar and observes worn kit',async()=>{
 const base=needs(presetFor('ball')),bank=[{id:1059,count:1},{id:1331,count:1}];
 const kit=wornKitPlan('ball',base,[{id:1985,count:1}],bank,[{id:1381,count:1}]);
 expect(plan(kit.need,[{id:1985,count:1}],bank)).toEqual({withdraw:bank,missing:[]});
 const absent=wornKitPlan('ball',base,[{id:1985,count:1}],[],[]);
 expect(absent.wear).toEqual([{id:1059,required:true}]);
 const missing=plan(absent.need,[{id:1985,count:1}],[]).missing;
 expect(missing).toEqual([{id:1059,count:1}]);
 const items=JSON.parse(readFileSync(new URL('../../../knowledge/items.json',import.meta.url),'utf8'));
 const shop=shopPlan(missing,{x:2947,z:3368,level:0},id=>items.find((i:any)=>i.id===id),nearestSeller);
 expect(shop.unsold).toEqual([]);expect(shop.buys).toMatchObject([{id:1059,count:1}]);
 expect(shop.coins).toBeGreaterThan(0);
 expect(wornKitPlan('ball',base,[],[],[{id:1059,count:1}]).need.has(1059)).toBe(false);
 expect(wornKitPlan('rj',base,[],bank,[])).toEqual({need:base,wear:[]});
 const worn:{id:number;count:number}[]=[],inventory=[...bank];
 let apply=true;
 const s={sdk:{getState:()=>({inventory}),getEquipment:()=>worn},ended:Promise.resolve({reason:'fixture'}),onTick:()=>()=>{},
  bot:{equipItem:async(row:{id:number;count:number})=>{if(apply)worn.push(row);return{success:true};}}} as unknown as Session;
 expect(await wearQuestKit(s,kit.wear)).toBeNull();
 expect(worn.map(i=>i.id)).toEqual([1059,1331]);
 worn.length=0;apply=false;
 expect(await wearQuestKit(s,absent.wear)).toBe('required worn item 1059 equip unobserved');
 inventory.length=0;
 expect(await wearQuestKit(s,absent.wear)).toBe('required worn item 1059 unavailable');
});

test('Romeo and Juliet letter predicates ignore Pirate message before acquisition and after handover',()=>{
 const inventory=[{id:433,name:'Pirate message',count:1}];
 const msgItem=()=>hasJulietMessage(inventory);
 expect(msgItem()).toBe(false);
 inventory.push({id:755,name:'Message',count:1});
 expect(msgItem()).toBe(true);
 inventory.splice(inventory.findIndex(i=>i.id===755),1);
 expect(inventory).toEqual([{id:433,name:'Pirate message',count:1}]);
 expect(!msgItem()).toBe(true);
 expect(hasJulietMessage([{id:755,count:0}])).toBe(false);
});

test('ball saved proof requires worn gloves, retained staff, quest XP, four QP and logout',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:2947,z:3368,level:0},vars:{226:0,101:0},
  inventories:{93:[{slot:0,id:1985,count:1}],94:[{slot:2,id:589,count:1},{slot:3,id:1381,count:1}],95:[{slot:0,id:1059,count:1},{slot:1,id:1331,count:1}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?77:1}))};
 const after=structuredClone(before);after.position={x:2928,z:3456,level:0};after.vars[226]=7;after.vars[101]=4;after.skills[3]!.rawExperience=1581250;
 after.inventories={93:[{slot:0,id:1381,count:1},{slot:1,id:2409,count:1},{slot:2,id:2411,count:1}],
  94:[{slot:2,id:589,count:1},{slot:3,id:1331,count:1},{slot:9,id:1059,count:1}],95:[]};
 const log='START 2947 3368 0\n'+[1059,1331].map(id=>`QUEST_SWEEP_WITHDRAW ${JSON.stringify({id,count:1,observed:true})}\nQUEST_SWEEP_WORN ${JSON.stringify({id,observed:true})}\n`).join('')
  +'QUEST_SWEEP_FLAG {"name":"Witch\'s House","state":"complete"}\nRESULT ok qp=4 eats=0\nLOGOUT logged-out\n';
 const verify=(text=log)=>questSweepChecks('ball-worn-kit',before,after,text,{id:'ball-worn-kit',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 after.skills[3]!.rawExperience--;expect(verify()).toMatchObject({reward:false});after.skills[3]!.rawExperience++;
 after.vars[101]=3;expect(verify()).toMatchObject({quest:false});after.vars[101]=4;
 after.inventories[93]!.shift();expect(verify().assets).toBe(false);
 expect(verify(log.replace('LOGOUT logged-out','')).logout).toBe(false);
 after.inventories[94]!.pop();expect(verify()).toMatchObject({worn:false});
});

test('Romeo and Juliet saved proof requires exact berry cost, five QP, retained Pirate message and logout',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:3210,z:3423,level:0},vars:{144:30,101:0},
  inventories:{93:[{slot:0,id:433,count:1},{slot:1,id:753,count:1},{slot:2,id:995,count:754},{slot:3,id:952,count:1}],95:[{slot:0,id:995,count:183752}],94:[{slot:4,id:1005,count:1}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?40:index===0?55:1}))};
 const after=structuredClone(before);after.vars[144]=100;after.vars[101]=5;
 after.inventories[93]!.splice(1,1);
 const log='START 3210 3423 0\nRJ_STAGE {"stage":30}\nQUEST_SWEEP_FLAG {"name":"Romeo & Juliet","state":"complete"}\nRESULT ok qp=5 eats=0\nLOGOUT logged-out\n';
 const verify=(text=log)=>questSweepChecks('rj-pirate-started',before,after,text,{id:'rj-pirate-started',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 after.vars[144]=30;expect(verify()).toMatchObject({quest:false});after.vars[144]=100;
 after.vars[101]=4;expect(verify()).toMatchObject({quest:false});after.vars[101]=5;
 after.inventories[93]!.push({slot:1,id:753,count:1});expect(verify()).toMatchObject({assets:false,questItems:false});after.inventories[93]!.pop();
 after.inventories[93]![0]!.count=0;expect(verify()).toMatchObject({assets:false,pirateMessage:false});after.inventories[93]![0]!.count=1;
 after.inventories[93]![1]!.count--;expect(verify()).toMatchObject({assets:false});after.inventories[93]![1]!.count++;
 expect(verify(log.replace('LOGOUT logged-out',''))).toMatchObject({logout:false});
 expect(verify(log.replace('"state":"complete"','"state":"started"'))).toMatchObject({questList:false});
});

test('RJ reads the fresh journal and refuses an unobserved stage instead of treating missing letters as completion',async()=>{
 const texts=['I can start this quest by talking to @dre@Romeo', 'I should go and speak to @dre@Juliet',
  'I should take the @dre@message@dbl@ from @dre@Juliet@dbl@ to @dre@Romeo',
  'I should find @dre@Father Lawrence@dbl@ and see how we can help',
  'I need to find the @dre@Apothecary@dbl@ to make a @dre@cadava potion',
  'I should take these @dre@cadava berries@dbl@ to the @dre@Apothecary',
  "I have to find @dre@Romeo@dbl@ and tell him what's happened.",'QUEST COMPLETE!'];
 texts.forEach((text,i)=>expect(rjJournalStage(text)).toBe([0,10,20,30,40,50,60,100][i]));
 expect(rjJournalStage('I should take this @dre@cadava potion@dbl@ to @dre@Juliet')).toBe(50);
 expect(rjJournalStage('I will have to find some @dre@cadava berries')).toBe(50);
 expect(rjJournalStage('started')).toBeUndefined();
 let allowOpen=true,body=texts[6]!;
 const commands:string[]=[],client={mainModalId:8134,ifType:(id:number)=>({text:id===8144?'Romeo & Juliet':id===8145?body:''})};
 const q={s:{client,sdk:{getDialog:()=>({isOpen:false})},direct:async(a:any)=>{
  commands.push(a.type);if(a.type==='closeModal')client.mainModalId=-1;
  if(a.type==='clickComponent'){expect(a.componentId).toBe(componentId('questlist:romeojuliet'));if(allowOpen){client.mainModalId=8134;body=texts[3]!;}}
  return{success:true};
 }},waitUntil:async(f:()=>boolean)=>f()} as unknown as Parameters<typeof readRjStage>[0];
 expect(await readRjStage(q)).toBe(30);
 expect(commands).toEqual(['closeModal','clickComponent','closeModal']);
 allowOpen=false;await expect(readRjStage(q)).rejects.toThrow('stage unobserved');
});

test('Hunt buys its missing apron from Thessalia instead of selecting Wydin back-room spawn',()=>{
 const at={x:3092,z:3243,level:0},missing=[{id:1963,count:3},{id:1005,count:1}];
 const items=JSON.parse(readFileSync(new URL('../../../knowledge/items.json',import.meta.url),'utf8'));
 const item=(id:number)=>items.find((i:any)=>i.id===id);
 const distance=(id:number)=>{const s=nearestSeller(item(id).debugname,at)!;return Math.max(Math.abs(s.tile.x-at.x),Math.abs(s.tile.z-at.z));};
 expect(spawnsByDistance(1005,at)).toContainEqual(expect.objectContaining({x:3010,z:3208,level:0}));
 expect(gatherPlan(missing,at,spawnsByDistance,distance).gathers).toContainEqual({id:1005,count:1,how:'spawn'});
 const gather=questGatherPlan('hunt',missing,at,distance);
 expect(gather.gathers).toEqual([]);
 const shop=shopPlan(gather.still,at,item,nearestSeller);
 expect(shop.unsold).toEqual([]);
 expect(shop.buys).toMatchObject([{id:1963,count:3,npcId:557},{id:1005,count:1,npcId:548,npc:'Thessalia',tile:{x:3204,z:3417,level:0}}]);
 expect(questGatherPlan('cog',[{id:1005,count:1}],at,distance).gathers).toEqual([{id:1005,count:1,how:'spawn'}]);
});

test('hunt reserves ten nonstackable bananas and a bought apron before gathering from a crowded pack',async()=>{
 const inventory=[{id:995,count:402},{id:1925,count:1},{id:555,count:2},
  ...Array.from({length:8},()=>({id:1891,count:1})),{id:1893,count:1},
  ...Array.from({length:2},()=>({id:1895,count:1})),...Array.from({length:5},()=>({id:373,count:1})),
  {id:952,count:1},{id:556,count:6},...Array.from({length:7},()=>({id:1963,count:1}))];
 const bank:{id:number;count:number}[]=[],deposits:number[]=[];
 const s={client:{objType:(id:number)=>({stackable:[995,555,556].includes(id)})},sdk:{getState:()=>({inventory,bank:{items:bank}})},
  bot:{depositItem:async(row:{id:number})=>{
   deposits.push(row.id);const count=inventory.filter(i=>i.id===row.id).reduce((n,i)=>n+i.count,0);
   for(let i=inventory.length-1;i>=0;i--)if(inventory[i]!.id===row.id)inventory.splice(i,1);
   bank.push({id:row.id,count});return{success:true};
  }}} as unknown as Session;
 expect(inventory).toHaveLength(28);
 const inputs=[{id:1963,count:3},{id:1005,count:1},{id:995,count:100},{id:556,count:5}];
 const keep=new Set([...needs(presetFor('hunt')).keys(),555,556,1891,1893,1895,...inputs.map(i=>i.id)]);
 expect(await reserveInputSlots(s,inputs,keep)).toBeNull();
 expect(deposits).toEqual([1925,373]);
 expect(bank).toEqual([{id:1925,count:1},{id:373,count:5}]);
 expect(inventory.filter(i=>i.id===1963)).toHaveLength(7);
 expect(inventory.filter(i=>i.id===1891)).toHaveLength(8);
 inventory.push(...Array.from({length:3},()=>({id:1963,count:1})),{id:1005,count:1});
 expect(inventory.filter(i=>i.id===1963)).toHaveLength(10);
 expect(inventory.length).toBeLessThanOrEqual(28);
});

test('Totem reads fresh journal text instead of guessing a stage from the started colour',async()=>{
 const texts=['I can start this quest by speaking to @dre@Kangai Mau',
  'I need to get into @dre@Lord Handelmorts Mansion',
  'I should get the R.P.D.T. men to deliver the crate now.',
  'I should get Wizard Cromperty to teleport me inside now.',
  'I got the R.P.D.T. men to deliver the teleport block to Lord Handelmort and teleported myself inside.',
  'QUEST COMPLETE!'];
 texts.forEach((text,stage)=>expect(totemJournalStage(text)).toBe(stage));
 expect(totemJournalStage('started')).toBeUndefined();
 let body=texts[3]!,allowOpen=true;
 const commands:string[]=[],client={mainModalId:8134,ifType:(id:number)=>({text:id===8144?'@dre@Tribal Totem':id===8145?body:''})};
 const q={s:{client,sdk:{getDialog:()=>({isOpen:false})},direct:async(a:any)=>{
  commands.push(a.type);if(a.type==='closeModal')client.mainModalId=-1;
  if(a.type==='clickComponent'){expect(a.componentId).toBe(componentId('questlist:totem'));if(allowOpen){client.mainModalId=8134;body=texts[1]!;}}
  return{success:true};
 }},waitUntil:async(f:()=>boolean)=>f()} as unknown as Parameters<typeof readTotemStage>[0];
 expect(await readTotemStage(q)).toBe(1);
 expect(commands).toEqual(['closeModal','clickComponent','closeModal']);
 allowOpen=false;
 await expect(readTotemStage(q)).rejects.toThrow('stage unobserved');
});

test('Totem customs crossing requires the paid fare and observed mainland landing',async()=>{
 let coins=60,position={x:2791,z:3183,level:0},land=true;
 const q={s:{} as Session,cnt:()=>coins,lvl:()=>position.level,near:(x:number,z:number,tol:number)=>Math.max(Math.abs(position.x-x),Math.abs(position.z-z))<=tol,
  guard:async()=>{},walk:async(_label:string,points:PathPoint[])=>{position={...points.at(-1)!,level:0};}};
 const route=(async(_s,legs)=>{
  const leg=legs[0]!;if(leg.kind!=='travel')throw Error('expected travel');
  expect(leg.travel.id).toBe('npc:customs_officer:ardougne@2772,3231');
  expect(leg.travel.coins).toBe(30);coins-=30;
  if(land)position=leg.to;
  return{ok:true,ticks:1};
 }) as typeof import('../../core/src/walk').walkRoute;
 await totemBoat(q,'npc:customs_officer:ardougne@2772,3231',route);
 expect(coins).toBe(30);expect(position.x).toBeLessThan(2745);
 coins=29;await expect(totemBoat(q,'npc:customs_officer:ardougne@2772,3231',route)).rejects.toThrow('has 29 coins: missing 995:30');
 coins=60;land=false;await expect(totemBoat(q,'npc:customs_officer:ardougne@2772,3231',route)).rejects.toThrow('arrival/fare unobserved');
});

test('Totem stages owned cakes and all three fares from the mainland without buying food',()=>{
 const preset=presetFor('totem'),required=needs(preset),optional=needs(preset,true);
 expect(required.get(995)).toBe(90);
 expect(required.has(1891)).toBe(false);
 const meals=plan(optional,[],[{id:1891,count:15},{id:1893,count:1},{id:1895,count:2}]);
 expect(meals.withdraw).toContainEqual({id:1891,count:8});
 expect(meals.withdraw).toContainEqual({id:1893,count:1});
 expect(meals.withdraw).toContainEqual({id:1895,count:2});
});

test('Totem mainland entry uses Barnaby and preserves both remaining fares without whole-world planning',async()=>{
 const player={worldX:2571,worldZ:3250,level:0},listeners=new Set<()=>void>(),boats:string[]=[];
 let tick=0,coins=90;
 const s={sdk:{getState:()=>({player,inventory:[{id:995,count:coins}]})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);}} as unknown as Session;
 const deps:PathDeps={pos:()=>({x:player.worldX,z:player.worldZ,level:0}),onTick:s.onTick,locs:()=>[],
  interactLoc:()=>{throw Error('unexpected interaction');},plan:(level,from,to)=>findLongPath(level,from.x,from.z,to.x,to.z),
  walk:(x,z)=>{player.worldX=x;player.worldZ=z;}};
 const world={route:()=>{throw Error('whole-world planning must not delay Totem entry');},blockedDoors:()=>[]};
 const route=(async(_s,legs)=>{
  const leg=legs[0]!;if(leg.kind!=='travel')throw Error('expected travel');boats.push(leg.travel.id);coins-=leg.travel.coins;
  player.worldX=leg.to.x;player.worldZ=leg.to.z;return{ok:true,ticks:1};
 }) as typeof import('../../core/src/walk').walkRoute;
 const timer=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
 try{
  await reachStart(s,world,presetFor('totem').position,'totem',async()=>deps,route);
  expect(boats).toEqual(['npc:captain_barnaby:brimhaven@2679,3275']);expect(coins).toBe(60);
  expect(Math.max(Math.abs(player.worldX-2791),Math.abs(player.worldZ-3183))).toBeLessThanOrEqual(3);
  player.worldX=2613;player.worldZ=3094;coins=90;
  await reachStart(s,world,presetFor('totem').position,'totem',async()=>deps,route);
  expect(boats).toHaveLength(2);expect(coins).toBe(60);
  expect(Math.max(Math.abs(player.worldX-2791),Math.abs(player.worldZ-3183))).toBeLessThanOrEqual(3);
  player.worldX=2571;player.worldZ=3250;coins=89;
  await expect(reachStart(s,world,presetFor('totem').position,'totem',async()=>deps,route)).rejects.toThrow('missing 995:90');
 }finally{timer();}
},30000);

test('Totem keeps the unstarted opening and skips finished crate steps for each observed started stage',async()=>{
 for(const initial of [0,1,2,3,4]){
  let stage=initial,label=false;
  const actions:string[]=[],texts=['I can start this quest by speaking to Kangai Mau','I need to get into Lord Handelmorts Mansion','to deliver the crate now','I should get Wizard Cromperty to teleport me inside now','teleported myself inside'];
  const client={ingame:true,mainModalId:-1,ifType:(id:number)=>({colour:id===componentId('questlist:totem')?(stage===0?0xf80000:0xf8f800):undefined,
   text:id===8144?'Tribal Totem':id===8145?texts[stage]:''})};
  const q={s:{client,sdk:{getDialog:()=>({isOpen:false}),getSkill:(name:string)=>({level:name==='Magic'?1:99})},direct:async(a:any)=>{
   client.mainModalId=a.type==='closeModal'?-1:8134;return{success:true};
  }},waitUntil:async(f:()=>boolean)=>f(),pos:()=>({worldX:2791,worldZ:3183,level:0}),st:()=>({inventory:[]}),
   xp:()=>0,cnt:(id:number)=>id===995?60:0,has:(id:number)=>id===1858&&label,
   talk:async(name:string)=>{actions.push(name);stage=name==='kangai 1'?1:3;},milestone:()=>{},
   walk:async(name:string)=>{if(name==='to cromperty')throw Error('reached wizard');},
   step:async(name:string,act:()=>Promise<void>,observed:()=>boolean)=>{actions.push(name);await act();expect(observed()).toBe(true);},
   opLoc:async()=>{label=true;},locAt:()=>undefined,useOnLoc:async()=>{label=false;stage=2;},
   converse:async()=>{},dialogOpen:()=>false,
   inv:()=>[{id:995,count:100}],
  } as unknown as Parameters<typeof completeTotem>[0];
  await expect(completeTotem(q,async(_q,id)=>{actions.push(id);})).rejects.toThrow('reached wizard');
  expect(actions.includes('kangai 1')).toBe(initial===0);
  expect(actions.includes('take label')).toBe(initial<2);
  expect(actions.includes('label on crate')).toBe(initial<2);
  expect(actions.includes('rpdt')).toBe(initial<3);
  expect(actions).toContain('npc:customs_officer:ardougne@2772,3231');
 }
});

test('Totem saved proof rejects missing reward, fare, transformed food, completion or logout',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:2571,z:3250,level:0},vars:{200:1,101:20},
  inventories:{93:[{slot:0,id:995,count:552}],95:[{slot:0,id:995,count:183752},{slot:1,id:1891,count:15},{slot:2,id:1893,count:1},{slot:3,id:1895,count:2}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?40:index===17?99:1}))};
 const after=structuredClone(before);after.position={x:2791,z:3182,level:0};after.vars[200]=5;after.vars[101]=21;
 after.skills[17]!.rawExperience=443750;
 after.inventories[93]![0]!.count-=90;after.inventories[93]!.push({slot:1,id:373,count:5});
 after.inventories[95]![1]!.count--;after.inventories[95]![2]!.count++;
 const log='START 2571 3250 0\nTOTEM_STAGE {"stage":1}\nTOTEM_TELEPORT_REFUSED Magic 1 < 51\n'
  +[[1891,8],[1893,1],[1895,2]].map(([id,count])=>'QUEST_SWEEP_WITHDRAW '+JSON.stringify({id,count,observed:true})).join('\n')
  +'\nTOTEM_BOAT {"id":"npc:customs_officer:ardougne@2772,3231","coins":30,"before":522,"after":492}\nTOTEM_BOAT {"id":"npc:captain_barnaby:brimhaven@2679,3275","coins":30,"before":492,"after":462}\n'
  +'QUEST_SWEEP_FLAG {"name":"Tribal Totem","state":"complete"}\nRESULT ok eats=1\nLOGOUT logged-out\n';
 const verify=(text=log)=>questSweepChecks('totem-started-cakes',before,after,text,{id:'totem-started-cakes',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 after.skills[17]!.rawExperience=0;expect(verify()).toMatchObject({reward:false});after.skills[17]!.rawExperience=443750;
 after.inventories[95]![2]!.count--;expect(verify()).toMatchObject({food:false});after.inventories[95]![2]!.count++;
 after.inventories[93]![0]!.count++;expect(verify()).toMatchObject({assets:false});after.inventories[93]![0]!.count--;
 after.vars[200]=1;expect(verify()).toMatchObject({quest:false});after.vars[200]=5;
 expect(verify(log.replace('LOGOUT logged-out',''))).toMatchObject({logout:false});
});

test('a started Vampire Slayer entry skips Morgan, whose started branch sets nothing, and still talks to Harlow',()=>{
 expect(vampireOpening('started',false)).toEqual({morgan:false,harlow:true});
 expect(vampireOpening('started',true)).toEqual({morgan:false,harlow:false});
 expect(vampireOpening('not started',false)).toEqual({morgan:true,harlow:true});
 expect(()=>vampireOpening('unknown',false)).toThrow('quest state unknown');
 expect(()=>vampireOpening('complete',false)).toThrow('already complete');
});

test('Vampire proof needs the started entry, completion 3, three QP and 120625 decoded Attack XP',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:3097,z:3267,level:0},vars:{178:1,101:17},
  inventories:{93:[{slot:0,id:1917,count:1},{slot:1,id:2347,count:1},{slot:2,id:1550,count:1},{slot:3,id:563,count:2}],94:[{slot:3,id:2402,count:1}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?75:index===6?1:50}))};
 const after=structuredClone(before);after.position={x:3078,z:9774,level:0};after.vars[178]=3;after.vars[101]=20;after.inventories[93]!.shift();
 // Retained Count fight: 25 damage at multiplier 100 yields 2,500 raw Attack tenths, plus the quest reward.
 before.skills[0]!.rawExperience=7059210;
 after.skills[0]!.rawExperience=8267960;after.skills[3]!.rawExperience=775;
 const log='START 3097 3267 0\nMILESTONE 2 400\nMILESTONE stake 420\nQUEST_SWEEP_FLAG {"name":"Vampire Slayer","state":"complete"}\nRESULT ok qp=3 eats=0\nLOGOUT logged-out\n';
 const verify=(text=log)=>questSweepChecks('vampire-started',before,after,text,{id:'vampire-started',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 expect(verify('MILESTONE 1 10\n'+log)).toMatchObject({opening:false});
 after.skills[0]!.rawExperience=before.skills[0]!.rawExperience+2500;expect(verify()).toMatchObject({reward:false});
 after.skills[0]!.rawExperience=8267961;expect(verify()).toMatchObject({reward:false});
 after.skills[0]!.rawExperience=before.skills[0]!.rawExperience+120625;expect(verify()).toMatchObject({reward:false});
 after.skills[0]!.rawExperience=before.skills[0]!.rawExperience+1206250;
 after.vars[101]=19;expect(verify()).toMatchObject({quest:false});after.vars[101]=20;
 after.inventories[93]!.pop();expect(verify()).toMatchObject({assets:false,budget:false});
});

test('teleport walks when law runes are held below the pinned spell Magic level',()=>{
 // Mightyrod (Magic1, two law runes) cast Varrock Teleport at 3097,3267,0 and got the Magic-level refusal.
 expect(teleportRefusal('magic:varrock_teleport',1,2)).toBe('Magic 1 < 25');
 expect(teleportRefusal('magic:varrock_teleport',25,2)).toBeUndefined();
 expect(teleportRefusal('magic:varrock_teleport',25,0)).toBe('no law rune');
 expect(teleportRefusal('magic:lumbridge_teleport',30,1)).toBe('Magic 30 < 31');
 expect(teleportRefusal('magic:trollheim_teleport',61,1)).toBeUndefined();
});

test('upstairs descent accepts the Draynor Manor Walk-down staircase at its real opIndex',()=>{
 // Mightyrod stopped at 3106,3363,1 with 'no way down from level 1' beside spookystairstop (op1=Walk-down).
 const stairs={id:1731,distance:3,optionsWithIndex:[{text:'Walk-down',opIndex:1}]};
 const door={id:134,distance:1,optionsWithIndex:[{text:'Open',opIndex:1}]};
 expect(downward([door,stairs])).toEqual({loc:stairs,opIndex:1});
 const ladder={id:1746,distance:2,optionsWithIndex:[{text:'Climb-up',opIndex:1},{text:'Climb-down',opIndex:3}]};
 expect(downward([stairs,ladder])).toEqual({loc:ladder,opIndex:3});
 expect(downward([door,{id:1722,distance:1,optionsWithIndex:[{text:'Climb-up',opIndex:1}]}])).toBeUndefined();
});

test('Clock Tower mainland entry sends bounded corridor clicks before any whole-world planning wait',async()=>{
 for(const entry of [{x:3239,z:3275},{x:3305,z:3126}]){
  let tick=0,player={worldX:entry.x,worldZ:entry.z,level:0};
  const listeners=new Set<()=>void>(),boats:string[]=[],clicks:number[]=[];
  const s={sdk:{getState:()=>({player,inventory:[{id:995,count:112},{id:1929,count:1}]})},tick:()=>tick,
   onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);}} as unknown as Session;
  const deps:PathDeps={pos:()=>({x:player.worldX,z:player.worldZ,level:player.level}),onTick:s.onTick,locs:()=>[],
   interactLoc:()=>{throw Error('unexpected interaction');},plan:(level,from,to)=>findLongPath(level,from.x,from.z,to.x,to.z),
   walk:(x,z)=>{clicks.push(tick);player.worldX=x;player.worldZ=z;}};
  const world={route:()=>{throw Error('whole-world planning must not delay this entry');},blockedDoors:()=>[]};
  const sail=(async(_s,legs)=>{
   const leg=legs[0]!;expect(leg.kind).toBe('travel');if(leg.kind!=='travel')throw Error('not travel');
   boats.push(leg.travel.id);player={worldX:leg.to.x,worldZ:leg.to.z,level:leg.to.level};return{ok:true,ticks:0};
  }) as typeof import('../../core/src/walk').walkRoute;
  const timer=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
  try{await reachStart(s,world,presetFor('cog').position,'cog',async()=>deps,sail);}
  finally{timer();}
  expect(clicks[0]).toBeLessThan(10);
  expect(boats).toEqual(['npc:captain_tobias:karamja-musa-point@3028,3216','npc:customs_officer:ardougne@2772,3231']);
  expect(Math.max(Math.abs(player.worldX-2568),Math.abs(player.worldZ-3249))).toBeLessThanOrEqual(3);
 }
},30000);

test('Clock Tower leaves the boats when the pack pays the Ardougne Teleport',()=>{
 const start=presetFor('cog').position;
 const acct=(o:Partial<Account>)=>({skills:{magic:99},items:['lawrune','waterrune'],counts:{lawrune:2,waterrune:2},varps:{},coins:112,unlocks:['complete:elenaquest'],questStages:{elenaquest:30},...o}) as Account;
 expect(packSpellNear(acct({}),start)).toBe(true);
 expect(packSpellNear(acct({counts:{lawrune:1,waterrune:2}}),start)).toBe(false);
 expect(packSpellNear(acct({skills:{magic:50}}),start)).toBe(false);
 expect(packSpellNear(acct({questStages:{},unlocks:[]}),start)).toBe(false);
});

test('a spare Camelot cast takes the trophy to the dwarf past every waypoint of the way on foot',async()=>{
 let player={worldX:2642,worldZ:3444,level:0};
 const walks:PathPoint[][]=[],casts:string[]=[];
 await returnFishingContestTrophy({
  pos:()=>player,dash:async()=>{},locAt:()=>undefined,opLoc:async()=>{player={worldX:2643,worldZ:3442,level:0};},
  step:async(_label,act)=>{await act();},walk:async(_label,points)=>{walks.push(points);},
  spareCast:async(_label,comp,landing,dest)=>{casts.push(comp);expect(landing).toMatchObject({x:2757,z:3478});expect(dest).toMatchObject({x:2820,z:3487});return true;},
 });
 expect(casts).toEqual(['magic:camelot_teleport']);
 expect(walks).toEqual([[{x:2820,z:3487,tol:2}]]);
});

test('Magic1 trophy holder leaves the controlled contest gate before walking to the west dwarf',async()=>{
 let player={worldX:2642,worldZ:3444,level:0},cross=true;
 const actions:string[]=[];
 const q:Parameters<typeof returnFishingContestTrophy>[0]={
  pos:()=>player,
  dash:async(_label:string,x:number,z:number)=>{player={worldX:x,worldZ:z,level:0};},
  locAt:()=>undefined,
  opLoc:async(loc,op=1)=>{
   expect(loc).toEqual({id:47,x:2642,z:3442});expect(op).toBe(1);
   actions.push('gate');if(cross)player={worldX:2643,worldZ:3442,level:0};
  },
  step:async(_label:string,act:()=>unknown,arrived:()=>boolean,ticks=8,tries=4)=>{
   expect(ticks).toBe(8);expect(tries).toBe(4);
   for(let i=0;i<tries&&!arrived();i++)await act();
   if(!arrived())throw Error('gate exit unobserved');
  },
  walk:async(_label:string,points:PathPoint[])=>{
   expect(player.worldX).toBeGreaterThan(2642);actions.push('return');
   for(const point of points){
    const path=findLongPath(0,player.worldX,player.worldZ,point.x,point.z);
    const end=path.at(-1)!;
    expect(Math.max(Math.abs(end.x-point.x),Math.abs(end.z-point.z))).toBeLessThanOrEqual(point.tol??2);
    player={worldX:end.x,worldZ:end.z,level:0};
   }
  },
 };
 await returnFishingContestTrophy(q);
 expect(actions).toEqual(['gate','return']);
 expect(Math.max(Math.abs(player.worldX-2820),Math.abs(player.worldZ-3487))).toBeLessThanOrEqual(2);
 // An accepted click without the east landing must not start the return walk.
 cross=false;actions.length=0;player={worldX:2642,worldZ:3444,level:0};
 await expect(returnFishingContestTrophy(q)).rejects.toThrow('gate exit unobserved');
 expect(actions).toEqual(['gate','gate','gate','gate']);
},30000);

test('Fishing Contest reaches the west dwarf from the retained bank endpoint without the failed world goal',async()=>{
 let player={worldX:2615,worldZ:3332,level:0},tick=0,plans=0;
 const listeners=new Set<()=>void>();
 const state={player,nearbyNpcs:[{id:232,name:'Mountain Dwarf',x:2820,z:3487}]};
 const s={sdk:{getState:()=>state},tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);}} as unknown as Session;
 const deps:PathDeps={pos:()=>({x:player.worldX,z:player.worldZ,level:player.level}),onTick:s.onTick,
  interactLoc:()=>{throw Error('unexpected location interaction');},
  locs:()=>[],walk:(x:number,z:number)=>{player.worldX=x;player.worldZ=z;},
  plan:(level:number,from:{x:number;z:number},to:{x:number;z:number})=>{
   plans++;const path=findLongPath(level,from.x,from.z,to.x,to.z);
   expect(path.at(-1)).toMatchObject({x:to.x,z:to.z});return path;
  }};
 const world={route:()=>{throw Error('precondition no route to 2822,3489,0');},blockedDoors:()=>[]};
 const timer=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
 try{
  await reachStart(s,world,presetFor('fishingcompo').position,'fishingcompo',async()=>deps);
  expect(plans).toBeGreaterThan(0);
  expect(Math.max(Math.abs(player.worldX-2820),Math.abs(player.worldZ-3487))).toBeLessThanOrEqual(6);
  // A successful walk result without the matching observed NPC must not hand off the session.
  state.nearbyNpcs=[];
  await expect(reachStart(s,world,presetFor('fishingcompo').position,'fishingcompo',async()=>deps)).rejects.toThrow('west dwarf unobserved');
 }finally{timer();}
},30000);

// ballspinner.log:5017-5024: from the plank spawn at 3291,3652 the far walk stopped at 2790,3502, the client refused the
// straight fallback click to 2779,3491, and walkFar found no route to 2439,3187. Each leg here is planned as
// sessionWalker plans it, on pinned collision with the combat-19 account's deadly ground closed.
test('Observatory entry east of the closed pass takes Port Sarim boats and the pinned Ardougne path, never walkFar',async()=>{
 const grid=await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
 const {guardWalk}=await import('../../core/src/danger');
 const weak={skills:{attack:37,strength:1,defence:1,hitpoints:26,ranged:1,magic:1,prayer:1},items:[],counts:{}} as unknown as import('../../core/src/world').Account;
 const start=presetFor('itgronigen').position,karamja=new Set([...KARAMJA,[2772,3231]].map(([x,z])=>`${x},${z}`));
 expect(start).toEqual({level:0,x:2439,z:3187});
 for(const entry of [{x:2790,z:3502},{x:3291,z:3652}]){
  let tick=0,coins=116,player={worldX:entry.x,worldZ:entry.z,level:0};
  const listeners=new Set<()=>void>(),boats:string[]=[],clicks:{x:number;z:number}[]=[];
  const s={sdk:{getState:()=>({player,inventory:[{id:995,count:coins}]})},tick:()=>tick,
   onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);}} as unknown as Session;
  const deps:PathDeps={pos:()=>({x:player.worldX,z:player.worldZ,level:player.level}),onTick:s.onTick,locs:()=>[],
   interactLoc:()=>{throw Error('unexpected interaction');},
   plan:(level,from,to)=>{
    const path=guardWalk(grid as never,weak,{...from,level},{...to,level},32,()=>findLongPath(level,from.x,from.z,to.x,to.z));
    // An empty or short plan is the straight-line fallback that the client refused at 2779,3491. The courier's
    // Karamja corridor keeps its proven straight clicks (2850,3175 and 2772,3231 plan empty without the guard too).
    // The reception tile 2439,3187 is itself blocked; its path ends beside it at 2440,3187.
    const end=path.at(-1);
    if(!karamja.has(`${to.x},${to.z}`))expect(end&&Math.max(Math.abs(end.x-to.x),Math.abs(end.z-to.z))).toBeLessThanOrEqual(1);
    return path;
   },
   walk:(x,z)=>{clicks.push({x,z});player.worldX=x;player.worldZ=z;}};
  const world={route:()=>{throw Error('walkFar must not plan the Observatory leg');},blockedDoors:()=>[]};
  const sail=(async(_s,legs)=>{
   const leg=legs[0]!;if(leg.kind!=='travel')throw Error('not travel');
   boats.push(leg.travel.id);coins-=leg.travel.coins;player={worldX:leg.to.x,worldZ:leg.to.z,level:leg.to.level};return{ok:true,ticks:0};
  }) as typeof import('../../core/src/walk').walkRoute;
  const timer=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
  try{await reachStart(s,world,start,'itgronigen',async()=>deps,sail,()=>weak);}
  finally{timer();}
  expect(boats).toEqual(['npc:captain_tobias:karamja-musa-point@3028,3216','npc:customs_officer:ardougne@2772,3231']);
  expect(coins).toBe(56);
  // No click lands in the Big Wolf's reach (22 tiles round 2840,3497) or the refused tile.
  expect(clicks.some(c=>Math.max(Math.abs(c.x-2840),Math.abs(c.z-3497))<=22)).toBe(false);
  expect(clicks).not.toContainEqual({x:2779,z:3491});
  expect(Math.max(Math.abs(player.worldX-start.x),Math.abs(player.worldZ-start.z))).toBeLessThanOrEqual(3);
 }
 // Below both fares the entry refuses before any click.
 const player={worldX:2790,worldZ:3502,level:0};
 const s={sdk:{getState:()=>({player,inventory:[{id:995,count:59}]})},tick:()=>0} as unknown as Session;
 await expect(reachStart(s,{} as never,start,'itgronigen',async()=>{throw Error('no walk below the fares');},undefined,()=>weak)).rejects.toThrow('missing 995:60 for Observatory boat route');
},60000);

// Retained bank-stage.log: goTo reported "no route to 2850,3175,0" after Brimhaven. The courier walks that tile
// as a tolerance-5 pass-by point of one walkPath call.
test('the Karamja corridor keeps courier waypoint tolerances and resumes from the unpassed point',async()=>{
 let pos={x:2800,z:3200,level:0};
 const calls:PathPoint[][]=[];
 const walk=(async(_d:PathDeps,points:PathPoint[])=>{
  calls.push(points);
  if(calls.length===1){pos={x:2851,z:3176,level:0};return{ok:false,next:3,detail:'stalled'} as PathResult;}
  pos={x:2954,z:3147,level:0};return{ok:true,next:points.length} as PathResult;
 }) as unknown as typeof import('../../core/src/walk').walkPath;
 const r=await walkCorridor({pos:()=>pos} as unknown as PathDeps,KARAMJA,walk);
 expect(calls[0]).toEqual([{x:2774,z:3228,tol:3},{x:2800,z:3200,tol:5},{x:2850,z:3175,tol:5},{x:2920,z:3160,tol:5},{x:2956,z:3146,tol:3}]);
 expect(calls[1]).toEqual([{x:2920,z:3160,tol:5},{x:2956,z:3146,tol:3}]);
 expect(r).toEqual({ok:true,at:{x:2954,z:3147,level:0}});
});

test('a refused guard dog crossing returns the danger leg without blind retries',async()=>{
 let calls=0;
 const detail='walk danger from 2683,3271,0: route danger to 2618,3332,0: Guard dog';
 const walk=(async()=>{calls++;return{ok:false,next:0,detail} as PathResult;}) as unknown as typeof import('../../core/src/walk').walkPath;
 const r=await walkCorridor({pos:()=>({x:2683,z:3271,level:0})} as unknown as PathDeps,[[2618,3332,3]],walk);
 expect(calls).toBe(1);
 expect(r).toMatchObject({ok:false,detail});
});

test('a corridor that never reaches the last point fails after three bounded tries',async()=>{
 let n=0;
 const walk=(async()=>{n++;return{ok:false,next:0,detail:'no path'} as PathResult;}) as unknown as typeof import('../../core/src/walk').walkPath;
 const r=await walkCorridor({pos:()=>({x:2800,z:3200,level:0})} as unknown as PathDeps,KARAMJA,walk);
 expect(n).toBe(3);
 expect(r.ok).toBe(false);
});

test('asset equality treats an empty worn row as absent and still sees a worn item',()=>{
 const pack={93:[{slot:0,id:995,count:362}]};
 expect(equipment({inventories:pack} as any)).toBe(equipment({inventories:{...pack,94:[],95:[]}} as any));
 expect(equipment({inventories:pack} as any)).not.toBe(equipment({inventories:{...pack,94:[{slot:3,id:1351,count:1}]}} as any));
});

test('Sheep Shearer proof requires completion 22 and 3750 decoded Crafting XP at 25x',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={
  version:9,position:{x:2459,z:3385,level:0},vars:{179:0,101:3},inventories:{},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:1000,xp:100,level:10})),
 };
 const after=structuredClone(before);
 after.vars[179]=22;after.vars[101]=4;
 after.skills[12]!.rawExperience+=37500;after.skills[12]!.xp+=3750;
 const record={id:'bank-stage',exit:0,timedOut:false,saveMatched:true,seconds:0};
 const checks=()=>questSweepChecks('bank-stage',before,after,'',record);
 expect(checks()).toMatchObject({quest:true,reward:true});
 after.vars[179]=21;
 expect(checks()).toMatchObject({quest:false,reward:true});
 after.vars[179]=22;
 after.skills[12]!.rawExperience=before.skills[12]!.rawExperience+375000;
 after.skills[12]!.xp=before.skills[12]!.xp+37500;
 expect(checks()).toMatchObject({quest:true,reward:false});
});

test('Fishing Contest proof requires completion 5 and 60925 decoded Fishing XP at 25x',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={
  version:9,position:{x:2615,z:3332,level:0},vars:{11:0,101:3},inventories:{},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:1000,xp:100,level:10})),
 };
 const after=structuredClone(before);
 after.vars[11]=5;after.vars[101]=4;
 after.skills[10]!.rawExperience+=609250;after.skills[10]!.xp+=60925;
 const record={id:'fishing-stage',exit:0,timedOut:false,saveMatched:true,seconds:0};
 const checks=()=>questSweepChecks('fishing-stage',before,after,'',record);
 expect(checks()).toMatchObject({quest:true,reward:true});
 after.vars[11]=4;
 expect(checks()).toMatchObject({quest:false,reward:true});
 after.vars[11]=5;
 after.skills[10]!.rawExperience=before.skills[10]!.rawExperience+6092500;
 after.skills[10]!.xp=before.skills[10]!.xp+609250;
 expect(checks()).toMatchObject({quest:true,reward:false});
 before.inventories={93:[{slot:0,id:995,count:7350},{slot:1,id:313,count:2},{slot:2,id:1550,count:1}]};
 after.inventories={93:[{slot:0,id:995,count:7345},{slot:1,id:27,count:1}]};
 expect(checks().assets).toBe(true);
 after.inventories[93]!.pop();
 expect(checks().assets).toBe(false);
});

test('retained Ghost verification requires the saved skull debit, exact Prayer reward and protected supplies',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:3113,z:9555,level:0},vars:{107:4,101:12},
  inventories:{93:[{slot:0,id:553,count:1},{slot:1,id:556,count:3}],94:[{slot:2,id:552,count:1}],95:[{slot:0,id:1436,count:243}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?26:1}))};
 const after=structuredClone(before);after.position={x:3246,z:3193,level:0};after.vars[107]=5;after.vars[101]=13;after.inventories[93]!.shift();after.skills[5]!.rawExperience=281250;after.skills[5]!.xp=28125;
 const log='START 3113 9555 0\nQUEST_SWEEP_RETAINED_SKULL {}\nGHOST_RETAINED_SKULL {}\nQUEST_SWEEP_FLAG {"name":"The Restless Ghost","state":"complete"}\nRESULT ok qp=1\nLOGOUT logged-out\n';
 const verify=()=>questSweepChecks('retained-ghost',before,after,log,{id:'retained-ghost',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 after.skills[5]!.rawExperience=28125;expect(verify()).toMatchObject({reward:false});after.skills[5]!.rawExperience=281250;
 after.inventories[95]![0]!.count--;expect(verify().assets).toBe(false);after.inventories[95]![0]!.count++;
 after.inventories[93]!.push({slot:0,id:553,count:1});expect(verify()).toMatchObject({skull:false});
 after.inventories[93]!.pop();const banked=structuredClone(before);banked.position={x:3094,z:3491,level:0};banked.inventories[93]!.shift();banked.inventories[95]!.push({slot:1,id:553,count:1});
 const withdrawal='QUEST_SWEEP_WITHDRAW {"id":553,"count":1,"before":0,"after":1,"bankBefore":1,"bankAfter":0,"observed":true}\n';
 const bankVerify=(text:string)=>questSweepChecks('banked-ghost',banked,after,text,{id:'banked-ghost',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(bankVerify(log+withdrawal)).every(Boolean)).toBe(true);expect(bankVerify(log)).toMatchObject({bankedSkull:false});
});

test('the plan withdraws what the pack lacks and names what the bank cannot cover',()=>{
 const need=needs({inventory:[{id:434,count:1},{id:434,count:5},{id:436,count:4},{id:440,count:2}]});
 expect(need.get(434)).toBe(6);
 const p=plan(need,[{id:434,count:2}],[{id:434,count:10},{id:436,count:1}]);
 expect(p.withdraw).toEqual([{id:434,count:4},{id:436,count:1}]);
 expect(p.missing).toEqual([{id:436,count:3},{id:440,count:2}]);
 expect(plan(need,[{id:434,count:6},{id:436,count:4},{id:440,count:2}],[])).toEqual({withdraw:[],missing:[]});
});

test('preset food is split from the quest items',()=>{
 const preset={inventory:[{id:434,count:6},{id:379,count:4}]};
 expect([...needs(preset)]).toEqual([[434,6]]);
 expect([...needs(preset,true)]).toEqual([[379,4]]);
 expect(needs({coins:200}).get(995)).toBe(200);
});

test('the nearest bank is on the same floor and closest by tiles',()=>{
 expect(nearestBank({x:3222,z:3218,level:0})).toMatchObject({x:3269,z:3167});
 expect(nearestBank({x:2930,z:3450,level:0})).toMatchObject({x:2947,z:3368});
});

test('Gnome entry selects Ardougne north; distance selection alone does not prove its approach',()=>{
 expect(nearestBank({x:2459,z:3385,level:0})).toMatchObject({x:2618,z:3332,level:0});
});

test('Heckel ladder return leaves the Grand Tree before the north gate approach',async()=>{
 let player={worldX:2466,worldZ:3494,level:0},tick=0,cross=true,walkOk=true;
 const actions:any[]=[],walks:unknown[]=[],listeners=new Set<()=>void>();
 const s={sdk:{getState:()=>({player})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{actions.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{
  tick++;
  if(cross&&actions.at(-1)?.locId===1968)player={worldX:2466,worldZ:3491,level:0};
  if(actions.at(-1)?.locId===190)player={worldX:2461,worldZ:3382,level:0};
  for(const cb of listeners)cb();
 });
 const approach=async(to:{x:number;z:number;level:number})=>{
  walks.push(to);
  // The client refuses southbound clicks while still inside the closed tree doors.
  if(player.worldZ>3492||!walkOk)return{ok:false};
  player={worldX:to.x,worldZ:to.z,level:to.level};return{ok:true};
 };
 try{
  expect(await leaveStronghold(s,approach)).toMatchObject({ok:true});
  expect(actions.map(a=>[a.locId,a.x,a.z,a.optionIndex])).toEqual([[1968,2466,3492,1],[190,2459,3383,1]]);
  expect(walks).toEqual([{x:2461,z:3385,level:0}]);
  actions.length=0;walks.length=0;cross=false;player={worldX:2466,worldZ:3494,level:0};
  expect(await leaveStronghold(s,approach)).toMatchObject({ok:false,detail:'Grand Tree southern landing unobserved'});
  expect(walks).toEqual([]);expect(actions.map(a=>a.locId)).toEqual([1968]);
  actions.length=0;cross=true;walkOk=false;player={worldX:2466,worldZ:3494,level:0};
  expect(await leaveStronghold(s,approach)).toMatchObject({ok:false,detail:expect.stringContaining('Stronghold north gate approach failed')});
  expect(actions.map(a=>a.locId)).toEqual([1968]);
 }finally{timer();}
});

test('the Grand Tree bank approach verifies the ladder and the floor before walking west',async()=>{
 const {ascendGrandTree}=await import('../src/quest/sweep-travel');
 let tile={x:2465,z:3497,level:0};
 const io={pos:()=>tile,walk:async()=>({ok:true}),climb:async()=>{},wait:async(ok:()=>boolean)=>ok()};
 expect((await ascendGrandTree(io)).ok).toBe(false);
 tile={x:2466,z:3494,level:0};
 expect((await ascendGrandTree(io)).ok).toBe(false);
 expect((await ascendGrandTree({...io,climb:async up=>{if(up)tile={x:2467,z:3495,level:1};}})).ok).toBe(true);
});

test('the Grand Tree bar exit verifies both the ladder approach and the landing',async()=>{
 const {descendGrandTree}=await import('../src/quest/sweep-travel');
 let tile={x:2480,z:3487,level:1};
 const io={pos:()=>tile,walk:async()=>({ok:true}),climb:async()=>{},wait:async(ok:()=>boolean)=>ok()};
 expect((await descendGrandTree(io)).ok).toBe(false);
 tile={x:2466,z:3494,level:1};
 expect((await descendGrandTree(io)).ok).toBe(false);
 expect((await descendGrandTree({...io,climb:async()=>{tile={x:2467,z:3495,level:0};}})).ok).toBe(true);
});

test('the Jungle Potion crossing carries the full Shilo kit only for the immediate handoff',async()=>{
 const {jungleChainNeeds,upcomingQuestNeeds}=await import('../src/quest/sweep-plan');
 const crossing=jungleChainNeeds('junglepotion','zombiequeen,hero');
 expect(crossing?.kit).toEqual(upcomingQuestNeeds('zombiequeen',[],[]));
 expect(crossing?.food.get(385)).toBe(14);
 expect(jungleChainNeeds('junglepotion','hero,zombiequeen')).toBeUndefined();
 expect(jungleChainNeeds('junglepotion')).toBeUndefined();
});

test('western jungle approaches take Barnaby only from the mainland',async()=>{
 const {needsJungleBoat}=await import('../src/quest/sweep-travel');
 const {jungleFare}=await import('../src/quest/sweep-plan');
 const yanille={x:2613,z:3091,level:0};
 expect(jungleFare('junglepotion',yanille,presetFor('junglepotion').position)).toBe(30);
 expect(jungleFare('junglepotion',{x:2803,z:3062,level:0},presetFor('junglepotion').position)).toBe(0);
 const shilo={x:2884,z:2951,level:0};
 expect(needsJungleBoat('zombiequeen',{x:2503,z:3118,level:0},shilo)).toBe(true);
 expect(needsJungleBoat('junglepotion',{x:2686,z:3088,level:0},{x:2810,z:3086,level:0})).toBe(true);
 expect(needsJungleBoat('zombiequeen',{x:2803,z:3062,level:0},shilo)).toBe(false);
 expect(needsJungleBoat('zombiequeen',{x:2503,z:3118,level:1},shilo)).toBe(false);
});

test('a corridor that already crossed the gate leaves the player on the observed southern tile',async()=>{
 let player={worldX:2496,worldZ:3489,level:0};
 const s={sdk:{getState:()=>({player})},direct:async()=>{throw Error('unexpected gate click');}} as unknown as Session;
 expect(await leaveStronghold(s,async()=>{player={worldX:2461,worldZ:3382,level:0};return{ok:false};})).toEqual({ok:true});
});

test('north-side bank entry opens gate190 at its loc tile and observes the southern landing',async()=>{
 let player={worldX:2459,worldZ:3385,level:0},tick=0;
 const clicks:unknown[]=[],walks:unknown[]=[];
 const listeners=new Set<()=>void>();
 const s={sdk:{getState:()=>({player})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{tick++;if(clicks.length)player={worldX:2461,worldZ:3382,level:0};for(const cb of listeners)cb();});
 try{
  const result=await leaveStronghold(s,async(to)=>{walks.push(to);player={worldX:to.x,worldZ:to.z,level:0};return{ok:true};});
  expect(walks).toEqual([{x:2461,z:3385,level:0}]);
  expect(clicks).toEqual([{type:'interactLoc',x:2459,z:3383,locId:190,optionIndex:1,reason:'SDK'}]);
  expect(result.ok).toBe(true);
  expect(player.worldZ).toBe(3382);
 }finally{timer();}
});

test('a run resumed in the Hazeel cave climbs its stairs before the bank walk; above ground nothing is clicked',async()=>{
 const {leaveHazeelCave}=await import('../src/quest/sweep');
 let player={worldX:2570,worldZ:9680,level:0},tick=0;
 const clicks:any[]=[],walks:unknown[]=[];
 const listeners=new Set<()=>void>();
 const s={sdk:{getState:()=>({player})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{tick++;
  const last=clicks[clicks.length-1];
  if(last?.locId===2853&&player.worldZ>9000)player={worldX:2587,worldZ:3237,level:0};
  for(const cb of listeners)cb();});
 try{
  const result=await leaveHazeelCave(s,async(to)=>{walks.push(to);const t=to[to.length-1]!;player={worldX:t.x,worldZ:t.z,level:t.level};return{ok:true};});
  expect(result).toEqual({ok:true});
  expect(clicks.map(c=>[c.locId,c.x,c.z])).toEqual([[2853,2570,9683]]);
  expect(walks).toEqual([[{x:2570,z:9682,level:0}]]);
  expect(player).toEqual({worldX:2587,worldZ:3237,level:0});
  clicks.length=0;walks.length=0;
  expect(await leaveHazeelCave(s,async(to)=>{walks.push(to);return{ok:true};})).toEqual({ok:true});
  expect(clicks).toEqual([]);expect(walks).toEqual([]);
  player={worldX:2570,worldZ:9676,level:0};
  const stuck=await leaveHazeelCave(s,async()=>({ok:true}));
  expect(stuck).toEqual({ok:false,detail:'hazeel cave stairs foot 2570,9682,0 unobserved at 2570,9676,0'});
 }finally{timer();}
});

test('a run resumed in the Hazeel hideout takes the raft back before the stairs; a raft that does not move is told',async()=>{
 const {leaveHazeelCave}=await import('../src/quest/sweep');
 let player={worldX:2610,worldZ:9670,level:0},tick=0,drifts=true;
 const clicks:any[]=[],walks:unknown[]=[];
 const listeners=new Set<()=>void>();
 const s={sdk:{getState:()=>({player})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{tick++;
  const last=clicks[clicks.length-1];
  if(drifts&&last?.locId===2849&&player.worldX>2585)player={worldX:2567,worldZ:9680,level:0};
  if(last?.locId===2853&&player.worldZ>9000)player={worldX:2587,worldZ:3237,level:0};
  for(const cb of listeners)cb();});
 const approach=async(to:readonly any[])=>{walks.push(to);const t=to[to.length-1]!;player={worldX:t.x,worldZ:t.z,level:t.level};return{ok:true};};
 try{
  expect(await leaveHazeelCave(s,approach)).toEqual({ok:true});
  expect(walks).toEqual([[{x:2606,z:9692,level:0}],[{x:2570,z:9682,level:0}]]);
  expect(clicks.map(c=>[c.locId,c.x,c.z])).toEqual([[2849,2606,9693],[2853,2570,9683]]);
  expect(player).toEqual({worldX:2587,worldZ:3237,level:0});
  drifts=false;clicks.length=0;player={worldX:2606,worldZ:9692,level:0};
  expect(await leaveHazeelCave(s,approach)).toEqual({ok:false,detail:'hazeel hideout raft to 2567,9680,0 unobserved at 2606,9692,0'});
 }finally{timer();}
});

test('Mightyrod fortress box-room entry pushes the secret wall and descends the hall ladder before bank selection',async()=>{
 let player={worldX:3029,worldZ:3505,level:1},tick=0;
 const clicks:any[]=[],walks:unknown[]=[];
 const listeners=new Set<()=>void>();
 const s={sdk:{getState:()=>({player})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{tick++;
  const last=clicks[clicks.length-1];
  if(last?.locId===2341&&player.worldZ===3509)player={worldX:3030,worldZ:3510,level:1};
  if(last?.locId===1749&&player.level===1)player={worldX:3022,worldZ:3517,level:0};
  for(const cb of listeners)cb();});
 try{
  const result=await leaveFortress(s,async(to)=>{walks.push(to);const t=to[to.length-1]!;player={worldX:t.x,worldZ:t.z,level:t.level};return{ok:true};});
  expect(result).toEqual({ok:true});
  expect(clicks.map(c=>[c.locId,c.x,c.z])).toEqual([[2341,3030,3510],[1749,3022,3518]]);
  expect(clicks.some(c=>c.locId===2339)).toBe(false);
  expect(walks).toEqual([[{x:3030,z:3509,level:1}],[{x:3030,z:3516,level:1},{x:3029,z:3517,level:1},{x:3022,z:3517,level:1}],[{x:3016,z:3512,level:0}]]);
  expect(player).toEqual({worldX:3016,worldZ:3512,level:0});
  expect(nearestBank({x:player.worldX,z:player.worldZ,level:player.level}).level).toBe(0);
  // An unobserved wall tile refuses with its position instead of selecting a level-1 bank.
  player={worldX:3029,worldZ:3505,level:1};clicks.length=0;
  const stuck=await leaveFortress(s,async()=>({ok:true}));
  expect(stuck).toEqual({ok:false,detail:'fortress secret wall tile 3030,3509,1 unobserved at 3029,3505,1'});
  expect(clicks).toEqual([]);
 }finally{timer();}
});

// Mightyrod.log (run-biohazard-mightyrod-proof-exit): START 2555 3324 0 in the Mourner HQ, every bank walk
// client_rejected at the wall. With no teleport runes the exit is the HQ door and Kilron's ladder; east of the wall nothing.
test('Mightyrod in the Mourner HQ with no teleport runes leaves West Ardougne by Kilron; east of the wall is a no-op',async()=>{
 const {leaveWestArdougne}=await import('../src/quest/sweep');
 let player={worldX:2555,worldZ:3324,level:0},tick=0,dialog:any={isOpen:false};
 const clicks:any[]=[],walks:unknown[]=[],talks:any[]=[],answers:string[]=[];
 const listeners=new Set<()=>void>();
 const kilron={id:349,name:'Kilron',x:2556,z:3266,distance:2,index:7};
 const s={sdk:{getState:()=>({player,inventory:[],skills:[{name:'Magic',level:99}],nearbyLocs:[],nearbyNpcs:player.worldZ<3300?[kilron]:[]}),
   getEquipment:()=>[],getDialog:()=>dialog,
   clickDialogByText:async(re:RegExp)=>{answers.push(String(re));if(dialog.options?.some((o:any)=>re.test(o.text))){dialog={isOpen:false};player={worldX:2559,worldZ:3267,level:0};}return{success:true};},
   sendClickDialog:async()=>{dialog={isOpen:false};return{success:true};}},
  bot:{talkTo:async(n:any)=>{talks.push(n.id);dialog={isOpen:true,isWaiting:false,options:[{text:'Yes I do.'},{text:'No thanks.'}]};return{success:true};}},
  tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{tick++;
  const last=clicks[clicks.length-1];
  if(last?.locId===2036&&player.worldX===2551&&player.worldZ===3321)player={worldX:2551,worldZ:3319,level:0};
  for(const cb of listeners)cb();});
 const approach=async(to:readonly any[])=>{walks.push(to.map(t=>[t.x,t.z,t.level]));const t=to[to.length-1]!;player={worldX:t.x,worldZ:t.z,level:t.level};return{ok:true};};
 try{
  const result=await leaveWestArdougne(s,{approach,walled:()=>true});
  expect(result).toEqual({ok:true});
  expect(clicks.some(c=>c.type==='clickComponent')).toBe(false);
  expect(clicks.map(c=>[c.locId,c.x,c.z])).toEqual([[2036,2551,3320]]);
  expect(walks).toEqual([[[2551,3321,0]],[[2556,3268,0]]]);
  expect(talks).toEqual([349]);
  expect(answers).toEqual(['/yes i do/i']);
  expect(player.worldX).toBeGreaterThanOrEqual(2559);
  clicks.length=0;walks.length=0;talks.length=0;
  player={worldX:2662,worldZ:3301,level:0};
  expect(await leaveWestArdougne(s,{approach,walled:()=>true})).toEqual({ok:true});
  expect(clicks).toEqual([]);expect(walks).toEqual([]);expect(talks).toEqual([]);
 }finally{timer();}
});

// KnightRider.log and mmsmk1232.log: START 2546 3325 0 in the stairs room with its door open (loc 1531 at 2547,3325,
// Close); three walkTo 2551,3321 client_rejected, then 'hq door tile unobserved'. The open leaf walls the doorway tile
// off from the HQ, so the exit steps onto the doorway tile and shuts it before the HQ door walk.
test('KnightRider in the Mourner HQ stairs room shuts the open stairs door from its doorway before the HQ door walk',async()=>{
 const {leaveWestArdougne}=await import('../src/quest/sweep');
 let player={worldX:2546,worldZ:3325,level:0},tick=0,dialog:any={isOpen:false},leafOpen=true,shuts=true;
 const clicks:any[]=[],walks:unknown[]=[];
 const listeners=new Set<()=>void>();
 const kilron={id:349,name:'Kilron',x:2556,z:3266,distance:2,index:7};
 const locs=()=>leafOpen
  ?[{id:1531,name:'Door',x:2547,z:3325,optionsWithIndex:[{text:'Close',opIndex:1}]}]
  :[{id:1530,name:'Door',x:2546,z:3325,optionsWithIndex:[{text:'Open',opIndex:1}]}];
 const s={sdk:{getState:()=>({player,inventory:[],skills:[{name:'Magic',level:99}],nearbyLocs:locs(),nearbyNpcs:player.worldZ<3300?[kilron]:[]}),
   getEquipment:()=>[],getDialog:()=>dialog,
   clickDialogByText:async(re:RegExp)=>{if(dialog.options?.some((o:any)=>re.test(o.text))){dialog={isOpen:false};player={worldX:2559,worldZ:3267,level:0};}return{success:true};},
   sendClickDialog:async()=>{dialog={isOpen:false};return{success:true};}},
  bot:{talkTo:async()=>{dialog={isOpen:true,isWaiting:false,options:[{text:'Yes I do.'}]};return{success:true};}},
  tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{tick++;
  const last=clicks[clicks.length-1];
  if(shuts&&last?.locId===1531&&player.worldX===2547)leafOpen=false;
  if(last?.locId===2036&&player.worldX===2551&&player.worldZ===3321)player={worldX:2551,worldZ:3319,level:0};
  for(const cb of listeners)cb();});
 // The client refuses the HQ door walk while the leaf is open, as live.
 const approach=async(to:readonly any[])=>{walks.push(to.map(t=>[t.x,t.z,t.level]));const t=to[to.length-1]!;
  if(leafOpen&&t.x===2551&&t.z===3321)return{ok:false};
  player={worldX:t.x,worldZ:t.z,level:t.level};return{ok:true};};
 try{
  expect(await leaveWestArdougne(s,{approach,walled:()=>true})).toEqual({ok:true});
  expect(walks).toEqual([[[2546,3325,0]],[[2547,3325,0]],[[2551,3321,0]],[[2556,3268,0]]]);
  expect(clicks.filter(c=>c.type==='interactLoc').map(c=>[c.locId,c.x,c.z,c.optionIndex])).toEqual([[1531,2547,3325,1],[2036,2551,3320,1]]);
  expect(player.worldX).toBeGreaterThanOrEqual(2559);
  // A leaf that stays open refuses at the doorway with no HQ door walk.
  player={worldX:2546,worldZ:3325,level:0};leafOpen=true;shuts=false;clicks.length=0;walks.length=0;
  const stuck=await leaveWestArdougne(s,{approach,walled:()=>true});
  expect(stuck).toEqual({ok:false,detail:'west ardougne exit: stairs door shut unobserved at 2547,3325,0'});
  expect(walks).toEqual([[[2546,3325,0]],[[2547,3325,0]]]);
  expect(clicks.filter(c=>c.locId===1531)).toHaveLength(4);
 }finally{timer();}
});

// task-db12662c: 'start walk failed to {"level":0,"x":2591,"z":3336}: precondition no route'. The walker has no route
// through elenadoor2 (loc 2054, 2592,3339), so the sweep opens it and hands over inside.
const elenaSession=(opens:boolean)=>{
 const box={player:{worldX:2615,worldZ:3332,level:0},tick:0};
 const clicks:any[]=[],walks:Tile[]=[];
 const listeners=new Set<()=>void>();
 const door={id:2054,x:2592,z:3339,optionsWithIndex:[{text:'Open',opIndex:1}]};
 const s={sdk:{getState:()=>({player:box.player,nearbyLocs:[door]})},tick:()=>box.tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  direct:async(a:any)=>{clicks.push(a);return{success:true};}} as unknown as Session;
 const timer=startTickPump(()=>{box.tick++;
  const last=clicks[clicks.length-1];
  if(opens&&last?.locId===2054&&box.player.worldZ===3339)box.player={worldX:2592,worldZ:3338,level:0};
  for(const cb of listeners)cb();});
 const approach=async(to:Tile)=>{walks.push(to);box.player={worldX:to.x,worldZ:to.z,level:to.level};return{ok:true};};
 return{s,box,clicks,walks,timer,approach};
};
test('Biohazard start inside Elena\'s house: approach 2592,3339, open loc 2054 and end inside',async()=>{
 const {enterElenaHouse,inElenaHouse}=await import('../src/quest/sweep');
 const {s,box,clicks,walks,timer,approach}=elenaSession(true);
 try{
  expect(await enterElenaHouse(s,{approach})).toEqual({ok:true});
  expect(walks).toEqual([{x:2592,z:3339,level:0}]);
  expect(clicks.map(c=>[c.type,c.locId,c.x,c.z,c.optionIndex])).toEqual([['interactLoc',2054,2592,3339,1]]);
  const p=box.player;
  expect(p.worldZ).toBeLessThan(3339);
  expect(inElenaHouse({x:p.worldX,z:p.worldZ,level:p.level})).toBe(true);
  clicks.length=0;walks.length=0;
  expect(await enterElenaHouse(s,{approach})).toEqual({ok:true});
  expect(clicks).toEqual([]);expect(walks).toEqual([]);
 }finally{timer();}
});
test('Biohazard Elena door that never opens refuses after 4 clicks with the observed tile',async()=>{
 const {enterElenaHouse}=await import('../src/quest/sweep');
 const {s,clicks,timer,approach}=elenaSession(false);
 try{
  expect(await enterElenaHouse(s,{approach})).toEqual({ok:false,detail:'elena door unobserved at 2592,3339,0'});
  expect(clicks.length).toBe(4);
  expect(clicks.every(c=>c.locId===2054)).toBe(true);
 }finally{timer();}
});

// mightyrod.log: after the fortress exit and the Edgeville bank, QUEST_SWEEP_GATHER_PLAN planned 273 and 952 and left
// 272:1, so the run ended "missing 272:1". The only fish food spawn is on level 1 and spawn-index keeps one plane.
test('Ernest fish food has only a level-1 Manor spawn, so the ground-floor gather plan leaves it to the Manor trip',()=>{
 const bank={x:3094,z:3491,level:0};
 expect(spawnsByDistance(272,{...bank,level:1})).toContainEqual(expect.objectContaining({x:3108,z:3356,level:1}));
 const gathers=gatherPlan([{id:272,count:1}],bank,spawnsByDistance,()=>Infinity).gathers;
 expect(gathers).toEqual([{id:272,count:1,how:'spawn'}]);
 expect(leaveToManorTrip(gathers,true)).toEqual([]);
 expect(leaveToManorTrip(gathers,false)).toEqual(gathers);
 expect(manorFoodNeed('haunted',[{id:272,count:1},{id:273,count:1}])).toBe(true);
 expect(manorFoodNeed('haunted',[{id:272,count:2}])).toBe(false);
 expect(manorFoodNeed('cog',[{id:272,count:1}])).toBe(false);
});

const manorWorld=()=>{
 const s={pos:{x:3094,z:3491,level:0},held:0,ground:true as boolean,frontOpens:true,ops:[] as string[],walks:[] as string[],picks:0,poisonHeld:0,poisonGround:true,travels:[] as string[]};
 const io:ManorIO={
  pos:()=>({...s.pos}),held:item=>item.id===273?s.poisonHeld:s.held,
  ground:item=>item.id===273?(s.poisonGround&&s.pos.level===0&&s.pos.x===3097?{x:3097,z:3366}:undefined):(s.ground&&s.pos.level===1?{x:3108,z:3356}:undefined),
  travel:async to=>{s.travels.push(`${to.x},${to.z},${to.level}`);s.pos={...to};return{ok:true};},
  walk:async to=>{const t=to[to.length-1]!;
   // Each leg is a real level-local route in the pinned collision.
   if(t.level===s.pos.level&&(t.x!==s.pos.x||t.z!==s.pos.z))expect(findLongPath(t.level,s.pos.x,s.pos.z,t.x,t.z).at(-1)).toMatchObject({x:t.x,z:t.z});
   s.walks.push(`${t.x},${t.z},${t.level}`);if(t.level===s.pos.level)s.pos={...t};return{ok:true};},
  op:async loc=>{s.ops.push(`${loc.id}@${loc.x},${loc.z}`);
   if(loc.id===134&&s.frontOpens&&s.pos.z===3352)s.pos={x:3108,z:3354,level:0};
   if(loc.id===1730&&s.pos.level===0)s.pos={x:s.pos.x,z:s.pos.z+4,level:1};
   if(loc.id===1731&&s.pos.level===1)s.pos={x:s.pos.x,z:s.pos.z-4,level:0};},
  pickup:async(_g,item)=>{s.picks++;if(item.id===273){if(s.poisonGround){s.poisonGround=false;s.poisonHeld++;}}else if(s.ground){s.ground=false;s.held++;}},
  wait:async ok=>ok(),
 };
 return{s,io};
};
test('the Manor trip enters by the front door, picks up exactly one fish food upstairs and leaves by the back door',async()=>{
 const {s,io}=manorWorld();
 expect(await fetchManorFishFood(io,presetFor('haunted').position)).toEqual({ok:true});
 expect(s.ops).toEqual(['134@3108,3353','1730@3108,3363','1731@3108,3364']);
 expect(s.walks).toEqual(['3108,3352,0','3108,3362,0','3108,3356,1','3108,3366,1','3123,3361,0']);
 expect([s.held,s.picks]).toEqual([1,1]);
 expect(s.pos).toEqual({x:3123,z:3361,level:0});
});
test('the Manor trip takes the poison from the west room on the way to the stairs, or alone',async()=>{
 const both=manorWorld();
 expect(await fetchManorFishFood(both.io,presetFor('haunted').position,{food:true,poison:true})).toEqual({ok:true});
 // Through the three plain doors (loc_1530), never the closet door 3107,3367 that needs the closet key.
 expect(both.s.travels.slice(1)).toEqual([]);
 expect(both.s.walks.slice(1,9)).toEqual(['3106,3367,0','3101,3370,0','3100,3366,0','3097,3366,0','3099,3366,0','3101,3371,0','3106,3369,0','3108,3362,0']);
 expect(both.s.ops.slice(1,7)).toEqual(['1530@3106,3368','1530@3101,3371','1530@3099,3366','1530@3099,3366','1530@3101,3371','1530@3106,3368']);
 expect([both.s.poisonHeld,both.s.held,both.s.picks]).toEqual([1,1,2]);
 expect(both.s.pos).toEqual({x:3123,z:3361,level:0});
 const alone=manorWorld();
 expect(await fetchManorFishFood(alone.io,presetFor('haunted').position,{food:false,poison:true})).toEqual({ok:true});
 expect(alone.s.ops.filter(o=>!o.startsWith('1530@'))).toEqual(['134@3108,3353']);
 expect([alone.s.poisonHeld,alone.s.held]).toEqual([1,0]);
 const gone=manorWorld();gone.s.poisonGround=false;
 expect(await fetchManorFishFood(gone.io,presetFor('haunted').position,{food:false,poison:true})).toEqual({ok:false,detail:'manor fish food ground poison unobserved at 3097,3366,0'});
 expect(leaveToManorTrip([{id:272},{id:273},{id:952}],true,true)).toEqual([{id:952}]);
 expect(manorPoisonNeed('haunted',[{id:273,count:1}])).toBe(true);expect(manorPoisonNeed('haunted',[{id:272,count:1}])).toBe(false);
});
test('the Manor trip refuses with its position when the door, the spawn or the inventory credit is unobserved',async()=>{
 const shut=manorWorld();shut.s.frontOpens=false;
 expect(await fetchManorFishFood(shut.io,presetFor('haunted').position)).toEqual({ok:false,detail:'manor fish food front door entry unobserved at 3108,3352,0'});
 expect(shut.s.ops).toEqual(['134@3108,3353']);
 const taken=manorWorld();taken.s.ground=false;
 expect(await fetchManorFishFood(taken.io,presetFor('haunted').position)).toEqual({ok:false,detail:'manor fish food ground fish food unobserved at 3108,3356,1'});
 expect([taken.s.picks,taken.s.held]).toEqual([0,0]);
 const uncredited=manorWorld();uncredited.io.pickup=async()=>{uncredited.s.picks++;};
 expect(await fetchManorFishFood(uncredited.io,presetFor('haunted').position)).toEqual({ok:false,detail:'manor fish food inventory credit unobserved: 0 -> 0 at 3108,3356,1'});
 expect(uncredited.s.picks).toBe(3);
 expect(uncredited.s.ops).not.toContain('1731@3108,3364');
},30000);

test('the Ernest proof needs the observed Manor pickup and no banked fish food',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:3029,z:3505,level:1},vars:{32:0,101:0},
  inventories:{93:[{slot:0,id:995,count:490}],95:[{slot:0,id:273,count:1},{slot:1,id:952,count:1}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?75:1}))};
 const after=structuredClone(before);after.position={x:3110,z:3367,level:2};after.vars[32]=3;after.vars[101]=4;
 after.inventories={93:[{slot:0,id:995,count:790},{slot:1,id:275,count:1},{slot:2,id:952,count:1}]};
 const fort=['secret wall','hall ladder','front'].map(step=>`QUEST_SWEEP_FORTRESS {"step":"${step}","ok":true,"at":"0,0,0"}`).join('\n');
 const manor='QUEST_SWEEP_MANOR {"step":"pickup","ok":true,"at":"3108,3356,1","before":0,"after":1}\nQUEST_SWEEP_MANOR {"step":"back door","ok":true,"at":"3123,3361,0"}';
 const log=(extra:string)=>`START 3029 3505 1\n${fort}\n${extra}\nQUEST_SWEEP_FLAG {"name":"Ernest the Chicken","state":"complete"}\nRESULT ok qp=4 eats=0\nLOGOUT logged-out\n`;
 const verify=(text:string)=>questSweepChecks('ernest-fortress',before,after,text,{id:'ernest-fortress',exit:0,timedOut:false,saveMatched:true,seconds:0});
 expect(Object.values(verify(log(manor))).every(Boolean)).toBe(true);
 expect(verify(log(''))).toMatchObject({exit:false});
 expect(verify(log(manor.replace('"ok":true,"at":"3123','"ok":false,"at":"3123')))).toMatchObject({exit:false});
 before.inventories[95]!.push({slot:2,id:272,count:1});
 expect(verify(log(manor))).toMatchObject({entry:false});
});

test('every swept quest has a start tile, and an unknown quest refuses',()=>{
 expect(presetFor('doric').position).toMatchObject({level:0});
 expect(()=>presetFor('nosuchquest')).toThrow('no preset');
});

test('missing items a shop sells are bought with coins taken for them; unsold items stay missing', () => {
    const { shopPlan } = require('../src/quest/sweep');
    const item = (id: number) => ({ 1944: { debugname: 'egg', name: 'Egg', cost: 4 }, 1927: { debugname: 'bucket_milk', name: 'Bucket of milk', cost: 6 }, 753: { debugname: 'cadavaberries', name: 'Cadava berries', cost: 1 } } as any)[id];
    const seller = (d: string) => d === 'cadavaberries' ? null : { npc: 'Shop keeper', npcId: 1, tile: { x: 1, z: 1, level: 0 } };
    const p = shopPlan([{ id: 1944, count: 1 }, { id: 1927, count: 2 }, { id: 753, count: 1 }], { x: 0, z: 0, level: 0 }, item, seller);
    expect(p.buys.map((b: any) => [b.id, b.count])).toEqual([[1944, 1], [1927, 2]]);
    expect(p.unsold).toEqual([{ id: 753, count: 1 }]);
    expect(p.coins).toBe(3 * 4 + 3 * 6 * 2 + 100);
    // The floor is the values alone: below it a full shop cannot sell the order.
    expect(p.floor).toBe(4 + 6 * 2);
    expect(shopPlan([], { x: 0, z: 0, level: 0 }, item, seller).coins).toBe(0);

    const deathItem = (id: number) => (id === 560 ? { debugname: 'deathrune', name: 'Death rune', cost: 30 } : undefined);
    const runeSeller = () => ({ npc: 'Aubury', npcId: 553, tile: { x: 3253, z: 3402, level: 0 }, stock: 1000 });
    const runePlan = shopPlan([{ id: 560, count: 60 }], { x: 3254, z: 3420, level: 0 }, deathItem, runeSeller);
    expect(runePlan.coins).toBe(7 * 30 * 60 + 100);
    expect(runePlan.floor).toBe(30 * 60);
});

test('an unsold item is gathered from a ground spawn or, for milk, a cow and a bucket; the rest stays missing',()=>{
 const at={x:3200,z:3200,level:0},spawns=(id:number)=>id===753?[{x:3266,z:3361,level:0}]:[];
 const g=gatherPlan([{id:753,count:1},{id:MILK,count:1},{id:1205,count:2}],at,spawns);
 expect(g.gathers).toEqual([{id:753,count:1,how:'spawn'},{id:MILK,count:1,how:'milk'}]);
 expect(g.tools).toEqual([{id:BUCKET,count:1}]);
 expect(g.still).toEqual([{id:1205,count:2}]);
});

test('a nearer spawn beats a far shop; a nearer shop keeps the item in the shop plan',()=>{
 const at={x:3222,z:3218,level:0},spawns=(id:number)=>id===1944?[{x:3226,z:3299,level:0}]:[];
 expect(gatherPlan([{id:1944,count:1}],at,spawns,()=>500).gathers).toEqual([{id:1944,count:1,how:'spawn'}]);
 expect(gatherPlan([{id:1944,count:1}],at,spawns,()=>20).still).toEqual([{id:1944,count:1}]);
 expect(gatherPlan([{id:MILK,count:1}],at,spawns,()=>30).still).toEqual([{id:MILK,count:1}]);
});
test('milk is milked from a cow when the cow is nearer than both the milk spawn and the seller',()=>{
 const lumbridge={x:3222,z:3218,level:0};
 const farSpawn=(id:number)=>id===MILK?[{x:2685,z:3683,level:0}]:[];
 const g=gatherPlan([{id:MILK,count:1}],lumbridge,farSpawn,()=>700);
 expect(g.gathers).toEqual([{id:MILK,count:1,how:'milk'}]);expect(g.tools).toEqual([{id:BUCKET,count:1}]);expect(g.still).toEqual([]);
});

test('general stores come nearest first, one tile per keeper, and only general shops',()=>{
 const t=(x:number,z:number)=>({x,z,level:0});
 const sellers=new Map([['torch',[{shop:'generalshop7',npc:'Shop keeper',npcId:532,spawns:[t(2902,3146)],stock:1},{shop:'junglestore',npc:'Jiminua',npcId:560,spawns:[t(2767,3122)],stock:1}]],['pot',[{shop:'generalshop7',npc:'Shop keeper',npcId:532,spawns:[t(2902,3146)],stock:1},{shop:'generalshop1',npc:'Shop keeper',npcId:520,spawns:[t(3212,3246)],stock:1}]]]) as any;
 expect(generalStores(t(2768,3118),sellers).map(s=>s.npcId)).toEqual([532,520]);
});

test('garlic comes from the Draynor cupboard when the only seller is far away',()=>{
 const at={x:3092,z:3243,level:0};
 expect(gatherPlan([{id:1550,count:1}],at,()=>[],()=>600).gathers).toEqual([{id:1550,count:1,how:'loc'}]);
});

test('25 bones come from chickens, not 25 respawns of one bone spawn; a spawn count the nearby spawns cover stays a spawn',()=>{
 const at={x:3185,z:3436,level:0};
 const one=(id:number)=>id===526?[{x:3190,z:3436,level:0},{x:2500,z:3000,level:0}]:[];
 // Attack 3, Strength 1, no kit: a chicken (combat 1) dies to bare hands.
 expect(gatherPlan([{id:526,count:25}],at,one,()=>Infinity,undefined,3,1,undefined,1,1).gathers).toEqual([{id:526,count:25,how:'kill'}]);
 expect(gatherPlan([{id:526,count:1}],at,one,()=>Infinity,undefined,3,1,undefined,1,1).gathers).toEqual([{id:526,count:1,how:'spawn'}]);
});

test("Ned's rope in Draynor beats the Ardougne rope shops; a nearer shop still wins",()=>{
 const draynor={x:3092,z:3243,level:0};
 const g=gatherPlan([{id:954,count:1}],draynor,()=>[],()=>480);
 expect(g.gathers).toEqual([{id:954,count:1,how:'npc'}]);
 expect(g.coins).toBe(15);
 // The rope spawns on Karamja and past Catherby (2904,3152; 2786,3286) are farther than Ned.
 expect(gatherPlan([{id:954,count:1}],draynor,undefined,()=>480).gathers).toEqual([{id:954,count:1,how:'npc'}]);
 expect(gatherPlan([{id:954,count:1}],{x:2615,z:3290,level:0},()=>[],()=>3).still).toEqual([{id:954,count:1}]);
});

function apiSweepFixture(mode='normal'){
 let tick=0,stopped=false,opens=0,stages=0,runs=0,sends=0;const finished:any[]=[],goals:any[]=[],callbacks=new Set<()=>void>(),inventory:any[]=[],equipment:any[]=[],player={worldX:3185,worldZ:3436,level:0,lifeId:1,respawnCount:0,isDead:false},green=new Set(questDefinitions().filter(q=>['Jungle Potion','Shilo Village'].includes(q.name)).map(q=>q.id));
 const client:any={ingame:true,membersAccount:1,selfSlot:1,var:{108:0,320:0,321:0},executeBotAction:()=>({success:true}),ifType:(id:number)=>({colour:green.has(id)?0x00f800:0xf80000})};
 const prayers={activePrayers:Array(15).fill(false),prayerPoints:99};
 const state=()=>({player,inventory,equipment,skills:[],nearbyNpcs:[],nearbyPlayers:[],nearbyLocs:[],inGame:true,prayers,autoRetaliateEnabled:false});
 const s:any={name:'SweepOwned',client,ended:new Promise(()=>{}),tick:()=>tick,onTick:(f:()=>void)=>{callbacks.add(f);return()=>callbacks.delete(f);},sdk:{getState:state,getStateAge:()=>0,getInventory:()=>inventory,getEquipment:()=>equipment,getSkill:()=>({level:99,baseLevel:99})},direct:async()=>{sends++;return{success:true};}};
 if(mode==='sdk-reconnect'){const sdk:any=new BotSDK({botUsername:'SweepOwned',actionTimeout:50});Object.assign(sdk,s.sdk);sdk.connectionState='reconnecting';sdk.ws={readyState:WebSocket.OPEN,send:()=>{sends++;}};sdk.waitForConnection=async()=>{await Promise.resolve();client.executeBotAction=()=>({success:true});sdk.connectionState='connected';};s.sdk=sdk;}
 if(mode==='no-shilo')for(const q of questDefinitions())if(q.name==='Shilo Village')green.delete(q.id);
 if(mode==='prayer-low')s.sdk.getSkill=(name:string)=>({level:name==='Prayer'?42:99,baseLevel:name==='Prayer'?42:99});
 if(mode==='unknown-journal')client.ifType=()=>({colour:0xff0000});
 const deps:any={transit:()=>({pending:()=>mode==='transit-pending',returnVillage:async(stop:()=>boolean)=>{if(stop())throw Error('cleanup stopped');goals.push({cleanup:true});Object.assign(player,{worldX:2852,worldZ:2955});prayers.activePrayers[14]=false;},outbound:async(stop:()=>boolean)=>{if(mode==='transit-owner')client.executeBotAction=()=>({success:true});if(mode==='transit-stop')stopped=true;if(stop())throw Error('stopped');if(['transit-wood','transit-metal','transit-pending','transit-partial-owner','transit-deadline'].includes(mode)){Object.assign(player,{worldX:mode==='transit-wood'?2868:2876,worldZ:2953});prayers.activePrayers[14]=true;if(mode==='transit-partial-owner')client.executeBotAction=()=>({success:true});if(mode==='transit-deadline')tick=550;else stopped=true;throw Error('partial stockade');}goals.push({x:2880,z:2952,level:0,shilo:true});Object.assign(player,{worldX:2880,worldZ:2952});}}),exists:()=>false,stop:()=>stopped,open:async()=>{opens++;return s;},world:async()=>{if(mode==='owner-world')client.executeBotAction=()=>({success:true});if(mode==='client-world')s.client={...client};if(mode==='life-world')player.lifeId++;if(mode==='stop-world')stopped=true;return{};},go:async(_s:any,_world:any,to:any)=>{goals.push(to);Object.assign(player,{worldX:to.x,worldZ:to.z,level:to.level});tick+=mode==='deadline'?1000:2;for(const f of callbacks)f();return{ok:true};},loadout:async(view:any,kit:any)=>{stages++;if(mode==='sdk-reconnect'){const result=await view.sdk.sendUseItem(0);return{ok:false,failure:result.message};}if(mode==='missing')return{ok:false,failure:'owned stock missing'};if(mode==='false-stage')return{ok:true};if(mode==='owner-stage'){client.executeBotAction=()=>({success:true});await view.direct({type:'walkTo',x:1,z:1});}inventory.splice(0,inventory.length,...kit.pack.map((i:any,slot:number)=>({...i,slot})));equipment.splice(0,equipment.length,...kit.wear.map((i:any)=>({...i})));if(mode==='stop-stage')stopped=true;return{ok:true};},load:async(path:string)=>{const m:any=await import(path);const run=async(view:any)=>{runs++;if(mode==='throw')throw Error('native API failure');if(mode==='unknown')return undefined;return{ok:true,complete:true,scrollRead:true,inventory:view.sdk.getInventory()};};return{...m,runWatchtower:run,runTaiBwoWannaiTrio:run};},finish:async(sessions:any[],ok:boolean,detail:any)=>{finished.push({sessions,ok,detail});return{ok};}};
 return{s,client,inventory,equipment,finished,goals,deps,stats:()=>({opens,stages,runs,sends}),stop:()=>{stopped=true;}};
}
const apiOptions={cap:6000,xpRate:25,prepareTicks:1000,maximumCasts:25};
test('actual sweep explicitly dispatches imported non-main APIs on one strictly staged owned session',async()=>{for(const quest of ['tbwt','itwatchtower']){const f=apiSweepFixture();const options=quest==='tbwt'?apiOptions:{cap:6000,xpRate:25,prepareTicks:1000};const g=globalThis as any,old=g.QUEST_SESSION;try{g.QUEST_SESSION={name:'Unrelated'};await sweep('SweepOwned',quest,'fixture',options,f.deps);expect(f.stats()).toMatchObject({opens:1,stages:1,runs:1});expect(f.finished).toHaveLength(1);expect(f.finished[0].ok).toBe(true);expect(f.finished[0].sessions[0].client).toBe(f.client);expect(g.QUEST_SESSION.name).toBe('Unrelated');if(quest==='tbwt'){expect(f.goals[0]).toMatchObject({x:2852,z:2955});expect(f.goals.some(g=>g.shilo)).toBe(true);expect(f.inventory.find(i=>i.id===3150).count).toBe(21);expect(f.inventory.find(i=>i.id===379).count).toBe(1);expect(f.equipment.find(i=>i.slot===3).id).toBe(1381);}else{expect(f.inventory.find(i=>i.id===385).count).toBe(8);expect(f.inventory.find(i=>i.id===995).count).toBe(20);expect(f.equipment.find(i=>i.slot===3).id).toBe(1289);}}finally{if(old===undefined)delete g.QUEST_SESSION;else g.QUEST_SESSION=old;}}});
test('API options, Hero single-actor mode and an initial stop are rejected before login',async()=>{for(const [quest,options]of [['hero',apiOptions],['tbwt',undefined],['tbwt',{...apiOptions,maximumCasts:0}],['itwatchtower',{cap:6000,xpRate:0,prepareTicks:1000}]]){const f=apiSweepFixture();await expect(sweep('SweepOwned',quest as string,undefined,options as any,f.deps)).rejects.toThrow();expect(f.stats().opens).toBe(0);}const f=apiSweepFixture();f.stop();await expect(sweep('SweepOwned','tbwt',undefined,apiOptions,f.deps)).rejects.toThrow('stop');expect(f.stats().opens).toBe(0);});
test('mandatory stock failure, API throws and unknown results settle the original session once',async()=>{for(const mode of ['missing','false-stage','throw','unknown','stop-stage','stop-world','deadline','unknown-journal','no-shilo','prayer-low','transit-stop']){const f=apiSweepFixture(mode);await sweep('SweepOwned','tbwt',undefined,apiOptions,f.deps);expect(f.finished).toHaveLength(1);expect(f.finished[0].ok).toBe(false);expect(f.stats().runs).toBe(mode==='throw'||mode==='unknown'?1:0);}});
test('original owner is pinned before world/loadout awaits and foreign continuations cannot send or settle',async()=>{for(const mode of ['owner-world','owner-stage','client-world','life-world','sdk-reconnect','transit-owner']){const f=apiSweepFixture(mode);await sweep('SweepOwned','tbwt',undefined,apiOptions,f.deps);expect(f.stats()).toMatchObject({runs:0,sends:0});expect(f.finished).toHaveLength(0);if(!['owner-stage','sdk-reconnect','transit-owner'].includes(mode))expect(f.stats().stages).toBe(0);}});

test('known partial Shilo gates return under protection despite ordinary stop; unknown crossing and foreign ownership defer',async()=>{for(const mode of ['transit-wood','transit-metal','transit-deadline']){const f=apiSweepFixture(mode);await sweep('SweepOwned','tbwt',undefined,apiOptions,f.deps);expect(f.goals.some(g=>g.cleanup)).toBe(true);expect(f.finished).toHaveLength(1);expect(f.finished[0].ok).toBe(false);expect(f.s.sdk.getState().prayers.activePrayers[14]).toBe(false);expect(f.stats().runs).toBe(0);}for(const mode of ['transit-pending','transit-partial-owner']){const f=apiSweepFixture(mode);const result:any=await sweep('SweepOwned','tbwt',undefined,apiOptions,f.deps);expect(result.recoveryDeferred).toBe(true);expect(f.goals.some(g=>g.cleanup)).toBe(false);expect(f.finished).toHaveLength(0);expect(f.stats().runs).toBe(0);}});

test('Fishing Contest trains Fishing 10 with a small net; other quests and Fishing 10 train nothing',async()=>{
 const {questSkillTraining,NET}=await import('../src/quest/sweep');
 expect(questSkillTraining('fishingcompo',()=>1)).toMatchObject({skill:'Fishing',level:10,tools:[{id:NET,count:1}]});
 expect(questSkillTraining('fishingcompo',()=>10)).toBeNull();
 expect(questSkillTraining('imp',()=>1)).toBeNull();
});

test('Dragon Slayer from Varrock West: the planks come from a spawn outside the Wilderness',async()=>{
 const {outsideWilderness}=await import('../../core/src/gather');
 const {spawnsByDistance}=await import('../../core/src/spawn-index');
 const {wildernessLevel}=await import('../../core/src/prayer-guard');
 const varrock={x:3185,z:3437,level:0};
 // The nearest plank spawns to Varrock West lie at 3148,3671 (Wilderness 19).
 expect(wildernessLevel(spawnsByDistance(960,varrock)[0]!.x,spawnsByDistance(960,varrock)[0]!.z)).toBeGreaterThan(0);
 const plan=gatherPlan([{id:960,count:3}],varrock,spawnsByDistance,()=>Infinity,()=>[],99,1,()=>[]);
 expect(plan.gathers).toEqual([{id:960,count:3,how:'spawn'}]);
 const safe=outsideWilderness(spawnsByDistance(960,varrock));
 expect(safe.length).toBeGreaterThan(0);expect(safe.every(t=>wildernessLevel(t.x,t.z)===0)).toBe(true);
 // A Wilderness-only spawn is not a gather: the plan hands it to the shop plan.
 const wildOnly=gatherPlan([{id:960,count:1}],varrock,()=>[{x:3148,z:3671,level:0}],()=>Infinity,()=>[],99,1,()=>[]);
 expect(wildOnly.gathers).toEqual([]);expect(wildOnly.still).toEqual([{id:960,count:1}]);
 expect(outsideWilderness([{x:3239,z:3608,level:0},{x:3185,z:3437,level:0},{x:3046,z:10265,level:0}])).toEqual([{x:3185,z:3437,level:0}]);
});

test("The Knight's Sword: a redberry pie is baked from dough, a pie dish and redberries, with spare dough and redberries for a burn",async()=>{
 const {USE_SOURCES,COMBINE_SOURCES,COMBINE_CHOICE}=await import('../../core/src/gather');
 const palace={x:3222,z:3480,level:0};
 // Wydin in Port Sarim sells the flour and the redberries; the pie dish lies in the palace kitchen.
 const seller=(id:number)=>id===1933||id===1951?280:Infinity;
 const spawns=(id:number)=>id===2313?[{x:3222,z:3494,level:0},{x:2820,z:3455,level:0}]:id===1925?[{x:3220,z:3490,level:0},{x:3221,z:3491,level:0}]:[];
 const plan=gatherPlan([{id:2325,count:1}],palace,spawns,seller,()=>[],99,1,()=>[]);
 expect(plan.gathers).toEqual([
  {id:1925,count:3,how:'spawn',spare:2},{id:1929,count:3,how:'use',spare:2},{id:1953,count:3,how:'combine',spare:2},{id:2313,count:1,how:'spawn'},
  {id:2315,count:1,how:'combine'},{id:2321,count:1,how:'combine'},{id:2325,count:1,how:'use'},
 ]);
 expect(plan.still).toEqual([{id:1933,count:3,spare:2},{id:1951,count:3,spare:2}]);
 expect(USE_SOURCES[2325]).toMatchObject({uses:[2321],spare:2});
 expect(USE_SOURCES[2325]!.tiles).toContainEqual({x:3221,z:3497,level:0});
 expect(USE_SOURCES[1929]!.tiles).toContainEqual({x:3224,z:3494,level:0});
 expect([COMBINE_SOURCES[1953],COMBINE_SOURCES[2315],COMBINE_SOURCES[2321]]).toEqual([[1933,1929],[1953,2313],[2315,1951]]);
 expect(COMBINE_CHOICE[1953]!.test('Pastry dough.')).toBe(true);
 expect(COMBINE_CHOICE[1953]!.test('Bread dough.')).toBe(false);
});

test("Dragon Slayer: the unfired bowl is soft clay on a potter's wheel, made after the clay and its water",async()=>{
 const {USE_SOURCES,COMBINE_SOURCES,BRONZE_PICKAXE,useMenuChoice}=await import('../../core/src/gather');
 expect(USE_SOURCES[1791]).toMatchObject({uses:[1761],choice:'bowl'});
 expect(USE_SOURCES[1791]!.tiles.some(t=>t.x>=2935&&t.x<=2938&&t.z>=3289&&t.z<=3291)).toBe(false); // the Crafting Guild's
 const barbarian={x:3082,z:3420,level:0};
 const seller=(id:number)=>id===1929?250:Infinity;
 const plan=gatherPlan([{id:1791,count:1}],barbarian,()=>[],seller,()=>[],6,1,()=>[]);
 // The water comes from the Varrock square fountain (156 tiles), nearer than the water seller (250).
 expect(plan.gathers).toEqual([{id:434,count:1,how:'mine'},{id:1929,count:1,how:'use'},{id:1761,count:1,how:'combine'},{id:1791,count:1,how:'use'}]);
 expect(plan.still).toEqual([{id:1925,count:1}]);expect(plan.tools).toEqual([{id:BRONZE_PICKAXE,count:1}]);
 expect(COMBINE_SOURCES[1761]).toEqual([434,1929]);
 // The wheel menu: Make X / Make 10 / Make 5 / <product> for pot, pie dish and bowl. The bowl's own button is taken.
 const products=['Pot','Pie Dish','Bowl'];
 const options=products.flatMap((p,k)=>['Make X','Make 10','Make 5',p].map((text,j)=>({index:k*4+j+1,text})));
 expect(useMenuChoice({isOpen:true,options},null,'bowl')).toEqual({kind:'dialog',index:12});
 expect(useMenuChoice({isOpen:true,options:[{index:1,text:'Click here to continue'}]},null,'bowl')).toBeNull();
 expect(useMenuChoice({isOpen:true,options:options.filter(o=>o.text!=='Bowl')},null,'bowl')).toBeNull();
 const iface={isOpen:true,options:[{text:'Pot',componentId:1},{text:'Bowl',componentId:3}]};
 expect(useMenuChoice({isOpen:false,options:[]},iface,'bowl')).toEqual({kind:'interface',option:{text:'Bowl',componentId:3}});
 expect(useMenuChoice(null,null,'bowl')).toBeNull();
});

test("Merlin's Crystal: the wax comes off a Catherby beehive after its repellent and bucket; bat bones from a giant bat by bow",async()=>{
 const {gatherPlan,USE_SOURCES,KILL_SOURCES}=await import('../../core/src/gather');
 const {spawnsByDistance}=await import('../../core/src/spawn-index');
 // Bread is food for every other quest; Merlin's Crystal gives it to the beggar, so it is a need and not a meal.
 const need=needs(presetFor('merlin'),false,'merlin');
 // No step of the quest pays coins, so the preset's 500 are no need (sweep-needs.ts QUEST_UNPAID_COINS).
 expect([...need.keys()].sort()).toEqual([30,530,590,2309].sort());
 expect(needs(presetFor('merlin'),true,'merlin').has(2309)).toBe(false);expect(needs(presetFor('merlin')).has(2309)).toBe(false);
 expect(needs(presetFor('hazeelcult'),true,'hazeelcult').get(385)).toBe(4);
 expect(USE_SOURCES[30]?.uses).toEqual([28,1925]);expect(KILL_SOURCES[530]).toMatchObject({npcs:[78],chance:1});
 const catherby={x:2809,z:3441,level:0};
 const r=gatherPlan([{id:30,count:1},{id:530,count:1}],catherby,spawnsByDistance,()=>Infinity,undefined,6,97);
 // The repellent and the bucket are spawns in Catherby, gathered before the hive; the bat falls to the bow.
 expect(r.gathers.map(g=>`${g.id}:${g.how}`)).toEqual(['28:spawn','1925:spawn','30:use','530:kill']);
 expect(r.gathers.find(g=>g.id===530)?.kit).toBe('ranged');expect(r.still).toEqual([]);
 // A giant bat takes fifteen arrows a kill (six ran out on practice); a bear keeps the six.
 const {arrowsFor}=await import('../../core/src/gather');
 expect(arrowsFor(530,1)).toBe(15);expect(arrowsFor(2136,1)).toBe(6);
 // The quest's own fight, Sir Mordred, takes forty arrows more from a bow account.
 const {QUEST_ARROWS}=await import('../src/quest/sweep');
 expect(QUEST_ARROWS['merlin']).toBe(40);expect(QUEST_ARROWS['prince']).toBe(30);expect(QUEST_ARROWS['hazeelcult']).toBe(20);expect(QUEST_ARROWS['scorpion']).toBe(40);expect(QUEST_ARROWS['imp']).toBeUndefined();
 const {QUEST_CASTS}=await import('../src/quest/sweep');expect(QUEST_CASTS['hazeelcult']).toBe(12);expect(QUEST_CASTS['scorpion']).toBe(30);expect(QUEST_CASTS['imp']).toBeUndefined();
});

// A Jailer simulation: 47 hitpoints, a hit of 8 a landed cast or arrow. Its death puts the jail key on the ground; the
// pickup moves it to the pack. The bow fires one worn arrow per attack and empties the ammo slot.
async function jailerFight(start:{worn:{id:number;count:number;slot:number}[];pack:{id:number;count:number}[];magic?:number;ranged?:number;rejectEquip?:boolean}){
 const {fightForDrop}=await import('../../../scripts/generated/quest-lib');
 const worn=start.worn.map(i=>({...i})),pack=start.pack.map(i=>({...i}));
 let tick=0,hp=47,dropped=false,held=false;const log:string[]=[];
 const hit=()=>{hp-=8;if(hp<=0)dropped=true;};
 const take=(id:number,n:number)=>{const r=pack.find(i=>i.id===id);if(!r||r.count<n)throw Error(`short of ${id}`);r.count-=n;};
 const r=await fightForDrop({
  tick:()=>tick,worn:()=>worn,pack:()=>pack.filter(i=>i.count>0),ranged:()=>start.ranged??99,magic:()=>start.magic??50,blade:owned=>fireMeleeWeapon(owned,()=>99),
  target:()=>hp>0?{index:7}:undefined,engaged:()=>false,
  drop:()=>dropped&&!held?{x:2933,z:9693,id:1591}:undefined,held:()=>held,
  equip:async item=>{log.push(`equip ${item.id}`);if(item.id===1334||item.id===1266||start.rejectEquip){log.push(`equip rejected ${item.id}`);return;}const slot=[882,884,886,888,890,892].includes(item.id)?13:3;const at=worn.findIndex(w=>w.slot===slot);if(at>=0)worn.splice(at,1);worn.push({id:item.id,count:item.count,slot});take(item.id,item.count);},
  attack:async()=>{const w=worn.find(w=>w.slot===3);if(!w||w.id!==861){log.push(w?`melee ${w.id}`:'fists');hit();return;}const ammo=worn.find(w=>w.slot===13);if(!ammo||ammo.count<1){log.push('no ammo');return;}ammo.count--;log.push('arrow');hit();},
  cast:async(_n,component)=>{log.push(component);for(const [id,n] of [[558,1],[554,3],[556,2]] as const)take(id,n);hit();},
  pickup:async()=>{log.push('pickup');held=true;dropped=false;pack.push({id:1591,count:1});},
  wait:async()=>{tick++;},
 },150);
 return {r,log,pack,worn,hp};
}
const BOW={id:861,count:1,slot:3},STRIKE_RUNES=[{id:558,count:30},{id:554,count:90},{id:556,count:60}];

test('the Jailer with a depleted magic shortbow and staged Fire Strike runes dies to the strikes and the jail key is collected',async()=>{
 const {r,log,pack,hp}=await jailerFight({worn:[BOW,{id:882,count:0,slot:13}],pack:STRIKE_RUNES});
 expect(r.ok).toBe(true);expect(r.methods).toEqual(['magic']);expect(hp).toBeLessThanOrEqual(0);
 expect(log.filter(l=>l==='magic:fire_strike').length).toBe(6);expect(log).not.toContain('no ammo');expect(log).toContain('pickup');
 expect(pack.find(i=>i.id===1591)?.count).toBe(1);
 // Six casts at the cast rate of five ticks, then the pickup.
 expect(r.ticks).toBeLessThanOrEqual(30);
});

test('an emptied quiver turns the Jailer fight from the bow to the staged strikes',async()=>{
 const {r,log}=await jailerFight({worn:[BOW,{id:882,count:3,slot:13}],pack:STRIKE_RUNES});
 expect(r.ok).toBe(true);expect(r.methods).toEqual(['ranged','magic']);
 expect(log.filter(l=>l==='arrow').length).toBe(3);expect(log.filter(l=>l==='magic:fire_strike').length).toBe(3);
});

test('a magic shortbow with arrows in the pack wields them for the Jailer',async()=>{
 const {r,log}=await jailerFight({worn:[BOW],pack:[{id:882,count:40}]});
 expect(r.ok).toBe(true);expect(r.methods).toEqual(['ranged']);expect(log[0]).toBe('equip 882');expect(log.filter(l=>l==='arrow').length).toBe(6);
});

test('the Jailer fight refuses before any action without usable ammunition or strike runes',async()=>{
 const {DROP_FIGHT_REFUSAL}=await import('../../../scripts/generated/quest-lib');
 const {r,log}=await jailerFight({worn:[BOW,{id:882,count:0,slot:13}],pack:[{id:556,count:31},{id:554,count:1},{id:563,count:8}]});
 expect(r).toEqual({ok:false,detail:DROP_FIGHT_REFUSAL,methods:[],ticks:0});expect(DROP_FIGHT_REFUSAL).toBe('no usable ammunition or strike runes');expect(log).toEqual([]);
 // A bow the account cannot wield and no runes leave an unarmed account its fists, the last resort.
 const low=await jailerFight({worn:[],pack:[{id:861,count:1},{id:882,count:40}],ranged:40,magic:1});
 expect(low.r.ok).toBe(true);expect(low.r.methods).toEqual(['melee']);expect(low.log).toContain('fists');expect(low.log).not.toContain('equip 861');
});

const SCIMITAR=1333,STAFF=1381;
test('dropFightMethod keeps ranged first and magic second, then melee for a non-bow weapon',async()=>{
 const {dropFightMethod}=await import('../../../scripts/generated/quest-lib');
 // A worn rune scimitar with no ammunition and no strike runes fights in melee.
 expect(dropFightMethod([{id:SCIMITAR,count:1,slot:3}],[{id:563,count:3},{id:556,count:11}],99,1)).toEqual({kind:'melee'});
 // A rune scimitar in the pack is wielded for melee.
 expect(dropFightMethod([],[{id:SCIMITAR,count:1},{id:995,count:268}],99,1)).toEqual({kind:'melee',wield:{id:SCIMITAR,count:1}});
 // A worn bow with no arrows wields the pack scimitar.
 expect(dropFightMethod([{...BOW},{id:882,count:0,slot:13}],[{id:SCIMITAR,count:1}],99,1)).toEqual({kind:'melee',wield:{id:SCIMITAR,count:1}});
 // A bow with arrows is still ranged, even with a scimitar and strike runes in the pack.
 expect(dropFightMethod([{...BOW},{id:882,count:40,slot:13}],[{id:SCIMITAR,count:1},...STRIKE_RUNES],99,50)).toEqual({kind:'ranged'});
 // Strike runes with a staff are still magic before the scimitar.
 expect(dropFightMethod([{id:STAFF,count:1,slot:3}],[{id:SCIMITAR,count:1},...STRIKE_RUNES],1,50)?.kind).toBe('magic');
 // A pickaxe that the pack holds as a tool is no weapon beside a scimitar, in the pack or in the hand.
 const PICKAXE=1265,MITHRIL=1329;
 const best=(worn:{id:number;count:number;slot?:number}[],pack:{id:number;count:number}[],level=99)=>dropFightMethod(worn,pack,99,1,fireMeleeWeapon([...worn,...pack],()=>level));
 expect(best([],[{id:PICKAXE,count:1},{id:MITHRIL,count:1}])).toEqual({kind:'melee',wield:{id:MITHRIL,count:1}});
 expect(best([{id:PICKAXE,count:1,slot:3}],[{id:MITHRIL,count:1}])).toEqual({kind:'melee',wield:{id:MITHRIL,count:1}});
 expect(best([{id:MITHRIL,count:1,slot:3}],[{id:PICKAXE,count:1}])).toEqual({kind:'melee'});
 // A blade that the account cannot wield stays in the pack.
 expect(best([],[{id:PICKAXE,count:1},{id:SCIMITAR,count:1}],20)).toEqual({kind:'melee',wield:{id:PICKAXE,count:1}});
 // Coins and runes are not melee weapons: a worn bow with no ammunition still refuses.
 expect(dropFightMethod([{...BOW},{id:882,count:0,slot:13}],[{id:995,count:268},{id:563,count:3}],99,1)).toBeNull();
 // Named quest blades in the pack (Silverlight, Excalibur) replace a worn bow with no arrows.
 expect(dropFightMethod([{id:2883,count:1,slot:3}],[{id:2402,count:1}],99,1)).toEqual({kind:'melee',wield:{id:2402,count:1}});
 expect(dropFightMethod([{id:2883,count:1,slot:3}],[{id:35,count:1}],99,1)).toEqual({kind:'melee',wield:{id:35,count:1}});
});

test('the Jailer dies to a worn rune scimitar and to a pack scimitar wielded first',async()=>{
 const worn=await jailerFight({worn:[{id:SCIMITAR,count:1,slot:3}],pack:[{id:563,count:3},{id:556,count:11}],magic:1});
 expect(worn.r.ok).toBe(true);expect(worn.r.methods).toEqual(['melee']);expect(worn.log.filter(l=>l===`melee ${SCIMITAR}`).length).toBe(6);
 expect(worn.pack.find(i=>i.id===1591)?.count).toBe(1);
 const pack=await jailerFight({worn:[],pack:[{id:SCIMITAR,count:1}],magic:1});
 expect(pack.r.ok).toBe(true);expect(pack.r.methods).toEqual(['melee']);expect(pack.log[0]).toBe(`equip ${SCIMITAR}`);
 expect(pack.log.filter(l=>l===`melee ${SCIMITAR}`).length).toBe(6);
});

test.each([1333,1265])('the Jailer uses carried melee %i after a certificate with an empty worn bow',async weapon=>{
 const {r,log,pack,worn,hp}=await jailerFight({worn:[BOW,{id:882,count:0,slot:13}],pack:[{id:1334,count:1},{id:1266,count:1},{id:weapon,count:1},{id:563,count:3},{id:556,count:11}],magic:50});
 expect(r.ok).toBe(true);expect(r.methods).toEqual(['melee']);expect(hp).toBeLessThanOrEqual(0);
 expect(worn.find(i=>i.slot===3)?.id).toBe(weapon);expect(log[0]).toBe(`equip ${weapon}`);
 expect(log).not.toContain('equip 1334');expect(log).not.toContain('equip 1266');expect(log).not.toContain('no ammo');
 expect(log.filter(l=>l===`melee ${weapon}`).length).toBe(6);expect(pack.find(i=>i.id===1591)?.count).toBe(1);
 expect(pack.find(i=>i.id===1334)?.count).toBe(1);expect(pack.find(i=>i.id===1266)?.count).toBe(1);
});

test('the Jailer fight stops after an unobserved equip instead of selecting it again',async()=>{
 const {r,log,hp,pack}=await jailerFight({worn:[BOW],pack:[{id:SCIMITAR,count:1}],magic:1,rejectEquip:true});
 expect(r.ok).toBe(false);expect(r.detail).toBe(`equipment not observed: ${SCIMITAR}`);
 expect(log).toEqual([`equip ${SCIMITAR}`,`equip rejected ${SCIMITAR}`]);expect(hp).toBe(47);
 expect(pack.some(i=>i.id===1591)).toBe(false);expect(r.ticks).toBe(0);
});

test('Scorpion Catcher stages a magic shortbow account\'s owned arrows for the Jailer and leaves other quests on the core kit',async()=>{
 const {jailerBowKit}=await import('../src/quest/sweep');
 const owned=[{id:861,count:1},{id:882,count:40},{id:556,count:31}];
 expect(jailerBowKit('scorpion',owned,99,65,false)).toEqual({bow:861,arrows:882});
 expect(jailerBowKit('merlin',owned,99,65,false)).toBeNull();
 expect(jailerBowKit('scorpion',owned,99,65,true)).toBeNull();
 expect(jailerBowKit('scorpion',owned,60,65,false)).toBeNull();
 expect(jailerBowKit('scorpion',[{id:861,count:1}],99,65,false)).toBeNull();
});

test('Underground Pass reserves all four orbs even if no meal is eaten', async () => {
 const {slotsFor,slotNeed}=await import('../src/quest/sweep');
 // Three carried slots, six supplies and fourteen meals. Reserve the orbs once,
 // including the two slots already kept by the default sweep.
 for (const meals of [[{id:361,count:2},{id:329,count:12}], [{id:329,count:14}]]) {
  const supplies=[{id:884,count:5},...[590,1925,952,861,954].map(id=>({id,count:1})),...meals];
  const slots=slotsFor(supplies,[]);
  expect(slots).toBe(20);
  expect(slotNeed(slots,3,'upass')).toBe(24);
  expect(slotNeed(slots,3,'horror')).toBe(22);
  expect(slotNeed(slots+1,3,'upass')).toBe(25);
 }
});

test("Pirate's Treasure needs no bananas from the sweep: the script picks them on Karamja, and the bank pass keeps their slots",async()=>{
 const {QUEST_PICKUPS,slotsFor}=await import('../src/quest/sweep');
 expect(slotsFor(QUEST_PICKUPS.mortton!,[])).toBe(14);
 const hunt=needs(presetFor('hunt')),hazeel=needs(presetFor('hazeelcult'));
 expect(hunt.has(1963)).toBe(false);expect(hunt.get(1005)).toBe(1);expect(hunt.get(952)).toBe(1);
 // Ten bananas and the rum are held at once before the crate: eleven slots beyond the supplies, none for other quests.
 expect(slotsFor([{id:1005,count:1},...(QUEST_PICKUPS['hunt']??[])],[])).toBe(12);
 expect(QUEST_PICKUPS['imp']).toBeUndefined();
 expect(hazeel.has(385)).toBe(false);expect(needs(presetFor('hazeelcult'),true).get(385)).toBe(4);   // sharks are food
 expect(needs(presetFor('imp')).get(1470)).toBe(1);
});

test('a quest keeps its own items and every untradeable item out of the unneeded deposit',async()=>{
 const {keepsItem}=await import('../src/quest/sweep');
 const tradeable=(id:number)=>id===1438?true:id===291?false:undefined;
 expect(keepsItem('runemysteries',1438,tradeable)).toBe(true);
 expect(keepsItem('runemysteries',291,tradeable)).toBe(true);
 expect(keepsItem('sheep',291,tradeable)).toBe(true);
 // Murder Mystery's dagger and evidence come back out of the bank: the server counts them there and refuses the pickup.
 expect(keepsItem('murder',1813,tradeable)).toBe(true);expect(keepsItem('murder',1796,tradeable)).toBe(true);expect(keepsItem('cook',1813,tradeable)).toBe(tradeable(1813)===false);
 expect(keepsItem('sheep',1438,tradeable)).toBe(false);
 expect(keepsItem('sheep',995,tradeable)).toBe(false);
 // Sheep Herder's banked suit, prod and feed come back out for a resumed run: Orbon sells his suit at stage 1 only.
 for(const id of [278,279,284,285])expect(keepsItem('sheepherder',id,tradeable)).toBe(true);
 for(const id of [431,432,433])expect(keepsItem('hunt',id,tradeable)).toBe(true);
 expect(keepsItem('sheep',284,tradeable)).toBe(false);
});

test('withdrawal slots count a stack once and nothing for a stack the pack already holds; deposits free whole kinds and spare coins, food and quest items',async()=>{
 const {slotsFor,depositPlan,QUEST_PICKUP_SLOTS,slotNeed}=await import('../src/quest/sweep');
 const pack=[{id:995,count:500},...Array.from({length:5},()=>({id:385,count:1})),{id:1351,count:1},{id:590,count:1},{id:1438,count:1}];
 expect(slotsFor([{id:995,count:190}],pack)).toBe(0);
 expect(slotsFor([{id:563,count:1},{id:556,count:5}],pack)).toBe(2);
 expect(slotsFor([{id:1933,count:3},{id:995,count:190}],pack)).toBe(3);
 const keep=(id:number)=>id===1438;
 expect(depositPlan(pack,3,keep)).toEqual([]);
 const full=[{id:995,count:500},...Array.from({length:20},()=>({id:385,count:1})),...Array.from({length:6},()=>({id:1351,count:1})),{id:1438,count:1}];
 expect(full.length).toBe(28);
 expect(depositPlan(full,3,keep)).toEqual([{id:1351,count:-1}]);
 // Six axes free six slots; the seventh to tenth come from food beyond the allowance of eight.
 expect(depositPlan(full,10,keep)).toEqual([{id:1351,count:-1},{id:385,count:4}]);
 // Horror from the Deep banks the used jail key (1591) and dusty key (1590) before its meals, and the equa leaves are no meal.
 const poor=[...Array.from({length:18},(_,i)=>({id:5000+i,count:1})),{id:2128,count:1},{id:1591,count:1},{id:1590,count:1},{id:373,count:1},{id:373,count:1},{id:379,count:1},{id:379,count:1},{id:379,count:1}];
 const stay=(id:number)=>id>=5000||id===1590||id===1591,used=(id:number)=>id===1590||id===1591;
 expect(depositPlan(poor,5,stay,used,true)).toEqual([{id:2128,count:-1},{id:1591,count:-1},{id:1590,count:-1}]);
 expect(depositPlan(poor,5,stay,used)).toEqual([{id:2128,count:-1},{id:379,count:2}]);
 // A pack of 27 sharks and coins: only food can go, and only as much as the slots need.
 const sharks=[{id:995,count:30},...Array.from({length:27},()=>({id:385,count:1}))];
 expect(depositPlan(sharks,3,keep)).toEqual([{id:385,count:3}]);
 // The allowance holds food back while the need and the coins leave room (seven units at a need of 20); a need of 28 leaves none.
 expect(depositPlan(sharks,20,keep)).toEqual([{id:385,count:20}]);
 expect(depositPlan(sharks,28,keep)).toEqual([{id:385,count:27}]);
 // Three pots of flour plus the pickup reserve: a full pack of sharks banks eleven and keeps sixteen.
 expect(depositPlan(sharks,slotsFor([{id:1933,count:3}],sharks)+QUEST_PICKUP_SLOTS,keep)).toEqual([{id:385,count:11}]);
 // An edible quest ingredient the preset needs (Family Crest's cooked fish, 5) is kept whatever the pressure.
 const fishy=[{id:995,count:30},...Array.from({length:5},()=>({id:333,count:1})),...Array.from({length:22},()=>({id:385,count:1}))];
 expect(depositPlan(fishy,27,id=>id===333)).toEqual([{id:385,count:22}]);
 // Another quest's untradeable leftovers (eight kinds) are kept until the food is gone and the inputs still want
 // slots; then whole kinds go, as few as free the slots. Without `spare` they all stay.
 const spareIds=[901,902,903,904,905,906,907,908],spare=(id:number)=>spareIds.includes(id);
 const cluttered=[{id:995,count:300},...spareIds.map(id=>({id,count:1})),...Array(6).fill({id:385,count:1})];
 expect(depositPlan(cluttered,20,spare)).toEqual([{id:385,count:6}]);
 expect(depositPlan(cluttered,20,spare,spare)).toEqual([{id:385,count:6},{id:901,count:-1}]);
 expect(depositPlan(cluttered,22,spare,spare)).toEqual([{id:385,count:6},{id:901,count:-1},{id:902,count:-1},{id:903,count:-1}]);
 // Twenty balls of wool beside the coins: the reserve gives way to two slots and five sharks stay.
 const nine=[{id:995,count:30},...Array.from({length:9},()=>({id:385,count:1}))];
 expect(slotNeed(20,1)).toBe(22);
 expect(depositPlan(nine,slotNeed(20,1),keep)).toEqual([{id:385,count:4}]);
 // Demon Slayer's 25 bones and two rune stacks beside the coins: 27 slots, no food, the reserve floor cannot fit.
 const cakes=[{id:995,count:21000},...Array.from({length:7},()=>({id:1895,count:1}))];
 expect(slotNeed(27,1)).toBe(27);
 expect(depositPlan(cakes,slotNeed(27,1),keep)).toEqual([{id:1895,count:7}]);
 // Three pots of flour beside the coins keep the whole reserve and allowance.
 expect(slotNeed(3,1)).toBe(11);
 // The Dig Site keeps up to 14 finds: six items of an earlier row go to the bank, or the rock sample has no slot (run 52303563732).
 const digPack=[{id:946,count:1},{id:52,count:90},{id:1519,count:1},{id:1519,count:1},{id:1735,count:1},{id:1759,count:1}];
 expect(slotNeed(13,0,'dig')).toBe(27);
 expect(depositPlan(digPack,slotNeed(13,0,'dig'),()=>false).map(d=>d.id)).toEqual([946,52,1519,1735]);
 expect(depositPlan(digPack,slotNeed(13,0),()=>false)).toEqual([]);
});

test('a far start walks hub to hub in hops of at most 150 tiles that each bring the goal nearer; a near start has no hops',async()=>{
 const {hopsTo,MAX_HOP}=await import('../src/quest/sweep');
 const mansion={x:2740,z:3577,level:0},sarim={x:3013,z:3207,level:0};
 const hops=hopsTo(sarim,mansion);
 expect(hops.length).toBeGreaterThan(0);
 let at=sarim;
 for(const h of hops){expect(Math.max(Math.abs(h.x-at.x),Math.abs(h.z-at.z))).toBeLessThanOrEqual(MAX_HOP);at=h;}
 expect(Math.max(Math.abs(at.x-mansion.x),Math.abs(at.z-mansion.z))).toBeLessThanOrEqual(MAX_HOP);
 expect(hopsTo({x:3254,z:3420,level:0},{x:3185,z:3440,level:0})).toEqual([]);
 // A goal on another level gets no ground hubs.
 expect(hopsTo(sarim,{x:3209,z:3222,level:1})).toEqual([]);
});

test('an account left underground heads for the bank above it, and the sweep eats from 60 percent of its hitpoints',async()=>{
 const {nearestBanks,surfaceOf,eatAtFor}=await import('../src/quest/sweep');
 expect(surfaceOf({x:3120,z:9567,level:0})).toEqual({x:3120,z:3167,level:0});
 expect(surfaceOf({x:3120,z:3167,level:0})).toEqual({x:3120,z:3167,level:0});
 // The skull basement under the Wizards' Tower: Draynor, not Seers' Village.
 expect((nearestBanks({x:3120,z:9567,level:0})[0] as {site?:string})?.site).toBe('bank:draynor-bank:0');
 expect(eatAtFor(37)).toBe(22);expect(eatAtFor(99)).toBe(59);expect(eatAtFor(10)).toBe(10);
});

test('a seller across the water ranks behind one on the same landmass, and swordfish is food the deposit plan keeps',async()=>{
 const {sellersByTravel,travelDistance,SEA,depositPlan,isEdible}=await import('../src/quest/sweep');
 const alKharid={x:3269,z:3167,level:0},hamab={x:2781,z:2793,level:0},kortan={x:2615,z:3292,level:0};
 expect(travelDistance(alKharid,hamab)).toBe(488+SEA);
 expect(travelDistance(alKharid,kortan)).toBe(654);
 expect(sellersByTravel([{npc:'Hamab',tile:hamab},{npc:'Kortan',tile:kortan}],alKharid).map(s=>s.npc)).toEqual(['Kortan','Hamab']);
 // The Miscellania and Etceteria food shops lie across the water from Ardougne, past the seller limit; Rellekka does not.
 const ardougne={x:2655,z:3283,level:0},miscellania={x:2516,z:3864,level:0},etceteria={x:2602,z:3876,level:0},rellekka={x:2644,z:3680,level:0};
 expect(travelDistance(ardougne,miscellania)).toBe(581+SEA);expect(travelDistance(ardougne,etceteria)).toBe(593+SEA);
 expect(travelDistance(ardougne,rellekka)).toBe(397);expect(travelDistance(miscellania,etceteria)).toBe(86);
 expect(isEdible(373)).toBe(true);expect(isEdible(1895)).toBe(true);expect(isEdible(1387)).toBe(false);
 // TheFullMonty's pack: the staff, pots and talisman go; the allowance keeps five swordfish and two of four cake slices.
 const pack=[{id:995,count:17400},{id:1387,count:1},{id:1931,count:1},{id:1931,count:1},{id:1931,count:1},{id:1438,count:1},...Array.from({length:5},()=>({id:373,count:1})),...Array.from({length:4},()=>({id:1895,count:1}))];
 expect(depositPlan(pack,20,()=>false)).toEqual([{id:1387,count:-1},{id:1931,count:-1},{id:1438,count:-1},{id:1895,count:2}]);
});

test('a preset\'s trout and bread are optional food, its bananas and ale are quest items',async()=>{
 const {needs}=await import('../src/quest/sweep');
 const death={inventory:[...Array(10).fill({id:2309,count:1}),...Array(10).fill({id:333,count:1}),{id:1905,count:1},{id:2064,count:1}]} as any;
 expect([...needs(death).keys()]).toEqual([1905,2064]);
 expect(needs(death,true).get(333)).toBe(10);expect(needs(death,true).get(2309)).toBe(10);
 const hunt={inventory:[...Array(10).fill({id:1963,count:1})]} as any;
 expect(needs(hunt).get(1963)).toBe(10);
});

test('the hub chain toward an upstairs target is the chain toward the ground beneath it',async()=>{
 const {hopsTo}=await import('../src/quest/sweep');
 const ardougne={x:2684,z:3318,level:0},cupboard={x:3096,z:3268,level:1};
 expect(hopsTo(ardougne,cupboard)).toEqual([]);
 const hops=hopsTo(ardougne,{...cupboard,level:0});
 expect(hops.length).toBeGreaterThan(1);
 expect(hops.every(h=>h.level===0)).toBe(true);
});

test('a far walk from the Ardougne side to anywhere east of x 2950 crosses by the boats, whatever the floor',async()=>{
 const {eastOfArdougne}=await import('../src/quest/sweep');
 const ardougne={x:2655,z:3283,level:0};
 expect(eastOfArdougne(ardougne,{x:3108,z:3356,level:1})).toBe(true);   // Draynor Manor upstairs
 expect(eastOfArdougne(ardougne,{x:3190,z:3272,level:0})).toBe(true);   // Fred's farm
 expect(eastOfArdougne(ardougne,{x:2684,z:3318,level:0})).toBe(false);  // Ardougne itself
 expect(eastOfArdougne({x:3092,z:3243,level:0},{x:3222,z:3218,level:0})).toBe(false); // Draynor to Lumbridge
 expect(eastOfArdougne({x:2655,z:3283,level:1},{x:3222,z:3218,level:0})).toBe(false); // from upstairs: climb down first
});

test('a Taverley-side target is east of Ardougne for an account the Big Wolf would kill, and over the pass for a stronger one',async()=>{
 const {eastOfArdougne,mountainClosed,TAVERLEY_SIDE,fares,BOAT_FARES}=await import('../src/quest/sweep');
 const ardougne={x:2655,z:3283,level:0},kaqemeex={x:2925,z:3487,level:0};
 const monty={skills:{attack:69,strength:1,defence:1,hitpoints:37,magic:99}},strong={skills:{attack:90,strength:90,defence:90,hitpoints:82}};
 expect(TAVERLEY_SIDE(kaqemeex)).toBe(true);
 expect(TAVERLEY_SIDE({x:2946,z:3368,level:0})).toBe(false); // Falador bank: no mountain between
 expect(TAVERLEY_SIDE({x:2951,z:3450,level:0})).toBe(true);  // Doric's house, north of Falador
 expect(mountainClosed(monty)).toBe(true);
 expect(mountainClosed(strong)).toBe(false);
 expect(eastOfArdougne(ardougne,kaqemeex)).toBe(false);
 expect(eastOfArdougne(ardougne,kaqemeex,monty)).toBe(true);
 expect(eastOfArdougne(ardougne,kaqemeex,strong)).toBe(false);
 expect(eastOfArdougne({x:2946,z:3368,level:0},kaqemeex,monty)).toBe(false); // from Falador: the road
 // Catherby is on the Ardougne side for the weak account only: bound for Doric's house or Varrock it takes the boats.
 const catherby={x:2807,z:3441,level:0},doric={x:2951,z:3450,level:0},varrock={x:3210,z:3424,level:0};
 expect(eastOfArdougne(catherby,doric,monty)).toBe(true);
 expect(eastOfArdougne(catherby,varrock,monty)).toBe(true);
 expect(eastOfArdougne(catherby,doric,strong)).toBe(false);
 expect(eastOfArdougne(catherby,varrock,strong)).toBe(false);
 expect(eastOfArdougne(catherby,varrock)).toBe(false);
 expect(fares(ardougne,[kaqemeex],monty)).toBe(BOAT_FARES);
 expect(fares(ardougne,[kaqemeex],strong)).toBe(0);
});

test('westward over White Wolf Mountain a weak account takes the boats; a strong one, Karamja and Falador-to-Falador do not',async()=>{
 const {westOfMountain,fares,BOAT_FARES}=await import('../src/quest/sweep');
 const fresh={skills:{attack:1,strength:1,defence:1,hitpoints:10}},strong={skills:{attack:90,strength:90,defence:90,hitpoints:82}};
 const draynor={x:3100,z:3258,level:0},falador={x:2945,z:3370,level:0},almera={x:2522,z:3494,level:0},ardougne={x:2655,z:3283,level:0};
 expect(westOfMountain(draynor,almera,fresh)).toBe(true);
 // Protect from Melee does not open the pass: the walker's danger check refuses it at Prayer 47 too.
 expect(westOfMountain(draynor,almera,{skills:{...fresh.skills,prayer:47}})).toBe(true);
 expect(westOfMountain(falador,ardougne,fresh)).toBe(true);
 expect(westOfMountain({x:2925,z:3487,level:0},almera,fresh)).toBe(true);  // Taverley
 expect(westOfMountain(draynor,almera,strong)).toBe(false);
 expect(westOfMountain(draynor,{x:2655,z:3150,level:0},fresh)).toBe(false); // south of the boats' landing
 expect(westOfMountain({x:2954,z:3147,level:0},almera,fresh)).toBe(false);   // Musa Point, Karamja
 expect(westOfMountain(draynor,{x:2946,z:3368,level:0},fresh)).toBe(false);  // Falador bank
 expect(westOfMountain({x:3100,z:9700,level:0},almera,fresh)).toBe(false);  // underground
 expect(fares(draynor,[almera],fresh)).toBe(BOAT_FARES);
 expect(fares(draynor,[almera],strong)).toBe(0);
});

test('QUEST_SWEEP_EMPTY_SHOPS lists the item ids that no shop sells; QUEST_SWEEP_NO_TOLL_BANK keeps banks this side of the toll',async()=>{
 const {emptyShopIds,noTollBank,behindKharidToll}=await import('../src/quest/sweep');
 expect(noTollBank({QUEST_SWEEP_NO_TOLL_BANK:'1'})).toBe(true);
 expect(noTollBank({})).toBe(false);
 expect(behindKharidToll({x:3269,z:3166,level:0})).toBe(true);  // Al Kharid bank
 expect(behindKharidToll({x:3248,z:3193,level:0})).toBe(false); // the Ghost's end, east of Lumbridge
 expect(behindKharidToll({x:3253,z:3420,level:0})).toBe(false); // Varrock east bank
 // The Tourist Trap's end below the Shantay Pass: the pass lets a player out north for free, so Al Kharid's bank counts.
 expect(behindKharidToll({x:3306,z:3112,level:0})).toBe(true);
 expect(behindKharidToll({x:3222,z:3218,level:0})).toBe(false); // Lumbridge castle
 expect(behindKharidToll({x:3105,z:3162,level:0})).toBe(false); // Wizards' Tower
 expect([...emptyShopIds({QUEST_SWEEP_EMPTY_SHOPS:'556, 557,x,,314'})]).toEqual([556,557,314]);
 expect(emptyShopIds({}).size).toBe(0);
});

test('a strict sweep counts every shop as empty: a far spawn wins, and an item with no other source goes to the shops',async()=>{
 const {gatherSeller,strictSources}=await import('../src/quest/sweep');
 const seller=(id:number)=>id===1951||id===1933?30:Infinity;
 expect(strictSources({QUEST_SWEEP_STRICT_SOURCES:'1'})).toBe(true);
 expect(strictSources({})).toBe(false);
 expect(gatherSeller(seller,{})).toBe(seller);
 const at={x:3014,z:3210,level:0};
 const spawns=(id:number)=>id===1951?[{x:3267,z:3371,level:0}]:[];
 // Wydin's redberries are 30 tiles off and the spawn south-east of Varrock 253: the strict plan walks to the spawn.
 expect(gatherPlan([{id:1951,count:1}],at,spawns,seller,()=>[]).still).toEqual([{id:1951,count:1}]);
 const strict=gatherPlan([{id:1951,count:1},{id:1933,count:1}],at,spawns,gatherSeller(seller,{QUEST_SWEEP_STRICT_SOURCES:'1'}),()=>[]);
 expect(strict.gathers).toEqual([{id:1951,count:1,how:'spawn'}]);
 expect(strict.still).toEqual([{id:1933,count:1}]);
});

test('a strict sweep takes a shop its open record shows stocked when the gather is past the reach (shouldLookInShop)',async()=>{
 const {gatherSeller}=await import('../src/quest/sweep');
 const seller=(id:number)=>id===1951?30:Infinity;
 const at={x:3014,z:3210,level:0};
 const spawns=(id:number)=>id===1951?[{x:3267,z:3371,level:0}]:[];
 const env={QUEST_SWEEP_STRICT_SOURCES:'1'};
 // Stocked 9 opens in 10: (30 + 3) / 0.9 = 37 ticks of reach, and the spawn is 253 tiles off, so the shop wins.
 expect(gatherPlan([{id:1951,count:1}],at,spawns,gatherSeller(seller,env,()=>0.9),()=>[]).still).toEqual([{id:1951,count:1}]);
 // Stocked 1 open in 10: a reach of 330 ticks, past the spawn, so the spawn wins.
 expect(gatherPlan([{id:1951,count:1}],at,spawns,gatherSeller(seller,env,()=>0.1),()=>[]).gathers).toEqual([{id:1951,count:1,how:'spawn'}]);
});

test('a normal sweep prices a shop by its live stock: a camped shelf loses to a farther spawn, a shop with no record keeps its distance',async()=>{
 const {gatherSeller}=await import('../src/quest/sweep');
 const seller=(id:number)=>id===1951?30:Infinity;
 const at={x:3014,z:3210,level:0};
 const spawns=(id:number)=>id===1951?[{x:3267,z:3371,level:0}]:[];
 // No live record (chance 1): the shop 30 tiles off wins over the spawn 253 tiles off, as before.
 expect(gatherPlan([{id:1951,count:1}],at,spawns,gatherSeller(seller,{},()=>0,()=>false,()=>1),()=>[]).still).toEqual([{id:1951,count:1}]);
 // Stocked on 5 of 30 live opens (Jatix's vial): 30 + 5 misses * 12 = 90, under 253, so the shop wins.
 expect(gatherPlan([{id:1951,count:1}],at,spawns,gatherSeller(seller,{},()=>0,()=>false,()=>5/30),()=>[]).still).toEqual([{id:1951,count:1}]);
 // Stocked on 1 of 25: 30 + 24 misses * 12 = 318, past 253, so the spawn wins.
 expect(gatherPlan([{id:1951,count:1}],at,spawns,gatherSeller(seller,{},()=>0,()=>false,()=>1/25),()=>[]).gathers).toEqual([{id:1951,count:1,how:'spawn'}]);
 // Never stocked on record: the shop counts as empty.
 expect(gatherSeller(seller,{},()=>0,()=>false,()=>0)(1951)).toBe(Infinity);
});

test('the stock chance needs three opens; one lucky open is no chance, and an older record counts when the window holds too few',async()=>{
 const {shopStockChance}=await import('../src/quest/sweep');
 const {appendShopSeen}=await import('../../core/src/shop-seen');
 const {mkdtempSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const base=mkdtempSync(join(tmpdir(),'stock-chance-'));
 try{
  const now=10*3_600_000;
  const open=(at:number,count:number)=>appendShopSeen('live',{at,tick:1,bot:'b',shop:'wydins-food-store',items:[{id:1951,name:'Redberries',count}]},base);
  open(now-60_000,3);
  expect(shopStockChance('b',"Wydin's Food Store.",1951,now,base)).toBe(0);
  open(now-50_000,0);open(now-40_000,2);
  expect(shopStockChance('b',"Wydin's Food Store.",1951,now,base)).toBeCloseTo(2/3);
  // Past the six-hour window the last opens of any age count (recentStockChance).
  expect(shopStockChance('b',"Wydin's Food Store.",1951,now+7*3_600_000,base)).toBeCloseTo(2/3);
  expect(shopStockChance('b',undefined,1951,now,base)).toBe(0);
 }finally{rmSync(base,{recursive:true,force:true});}
});

test("a strict sweep picks Witch's House's leather gloves from a ground spawn; a normal sweep leaves required worn kit to the bank or a shop",async()=>{
 const at={x:2975,z:3369,level:0},missing=[{id:1985,count:1},{id:1059,count:1}];
 const prev=process.env.QUEST_SWEEP_STRICT_SOURCES;
 try{
  delete process.env.QUEST_SWEEP_STRICT_SOURCES;
  expect(questGatherPlan('ball',missing,at,()=>Infinity).still).toEqual([{id:1059,count:1}]);
  process.env.QUEST_SWEEP_STRICT_SOURCES='1';
  const strict=questGatherPlan('ball',missing,at,()=>Infinity);
  expect(strict.gathers.map(g=>[g.id,g.how])).toEqual([[1985,'spawn'],[1059,'spawn']]);
  expect(strict.still).toEqual([]);
 }finally{
  if(prev===undefined)delete process.env.QUEST_SWEEP_STRICT_SOURCES;else process.env.QUEST_SWEEP_STRICT_SOURCES=prev;
 }
});

test('a walk refused for harm names the waypoint that a Protect from Melee retry walks to',async()=>{
 const {dangerRefusedLeg,PROTECT_MELEE}=await import('../src/quest/sweep');
 // hosted run 47476860291, all 3 seeds
 const detail='far walk to 2618,3332,0: walk danger from 2683,3271,0: route danger to 2618,3332,0: Guard dog 2646,3325 needs 0 heal of food (expected damage 0.3)';
 expect(dangerRefusedLeg(detail)).toEqual({x:2618,z:3332,level:0});
 expect(dangerRefusedLeg('no route to 2618,3332,0')).toBeNull();
 expect(dangerRefusedLeg(undefined)).toBeNull();
 expect(PROTECT_MELEE).toEqual({index:14,level:43});
 const {refusedLegPrayer,praysRefusedLeg}=await import('../src/quest/sweep-plan');
 expect(refusedLegPrayer(detail)).toEqual(PROTECT_MELEE);
 // hosted run 52801140732: 42 hitpoints and no food below the Troll Stronghold
 const thrower=refusedLegPrayer('walk danger from 2880,3593,0: route danger to 2921,3570,0: Thrower Troll 2870,3600 needs 15 heal of food (expected damage 3.2)');
 expect(thrower).toMatchObject({index:13,level:40});
 // The walk past the throwers takes up to 14 points; one point is enough for every other refusal.
 expect([19,20].map(points=>praysRefusedLeg(thrower,83,points))).toEqual([false,true]);
 expect(praysRefusedLeg(thrower,39,83)).toBe(false);
 expect([0,1].map(points=>praysRefusedLeg(PROTECT_MELEE,43,points))).toEqual([false,true]);
});

test('the edible part of a preset\'s needs is reserved for the eaters',async()=>{
 const {reservedEdible}=await import('../src/quest/sweep');
 // Pirate's Treasure: 10 bananas (edible) and a white apron; Family Crest: 5 cooked trout.
 expect(reservedEdible(new Map([[1963,10],[1005,1]]))).toEqual({1963:10});
 expect(reservedEdible(new Map([[333,5],[995,100]]))).toEqual({333:5});
 expect(reservedEdible(new Map())).toEqual({});
 // Black Knight's Fortress carries a cabbage to eat nowhere but the hole: the preset's own needs reserve it.
 const {PRESETS}=await import('../../practice/src/presets');
 expect(reservedEdible(needs(PRESETS.quest_blackknight!))).toEqual({1965:1});
});

test('a meat no shop sells is a kill from its animal; an item with no source stays missing',async()=>{
 const {killSpawns,KILL_SOURCES}=await import('../../core/src/gather');
 const lumbridge={x:3222,z:3218,level:0};
 const plan=gatherPlan([{id:2132,count:1},{id:2134,count:1},{id:1759,count:3}],lumbridge,()=>[],()=>Infinity,id=>id===2132?[{x:3200,z:3260,level:0}]:[]);
 expect(plan.gathers).toEqual([{id:2132,count:1,how:'kill'}]);
 expect(plan.still).toEqual([{id:2134,count:1},{id:1759,count:3}]);
 // A shop that sells the item wins over the kill when it is nearer; Rufus 850 tiles away loses to the cows at 42.
 expect(gatherPlan([{id:2132,count:1}],lumbridge,()=>[],()=>30,id=>[{x:3200,z:3260,level:0}]).gathers).toEqual([]);
 expect(gatherPlan([{id:2132,count:1}],lumbridge,()=>[],()=>850,id=>[{x:3200,z:3260,level:0}]).gathers).toEqual([{id:2132,count:1,how:'kill'}]);
 // Cows, chickens, giant rats, bears and goblins have spawns in the knowledge.
 for(const id of Object.keys(KILL_SOURCES).map(Number))expect(killSpawns(id).length).toBeGreaterThan(0);
 // A bear (combat 21) is a kill only above Attack 21; a giant rat (6) dies to anyone.
 const bearSpawn=(id:number)=>id===2136||id===2134?[{x:2500,z:3160,level:0}]:[];
 expect(gatherPlan([{id:2136,count:1},{id:2134,count:1}],lumbridge,()=>[],()=>Infinity,bearSpawn,6)).toMatchObject({gathers:[{id:2134,how:'kill'}],still:[{id:2136,count:1}]});
 expect(gatherPlan([{id:2136,count:1}],lumbridge,()=>[],()=>Infinity,bearSpawn,21).still).toEqual([{id:2136,count:1}]);
 expect(gatherPlan([{id:2136,count:1}],lumbridge,()=>[],()=>Infinity,bearSpawn,22).gathers).toEqual([{id:2136,count:1,how:'kill'}]);
});

test('a spawn on another floor is found, after a nearer one on the same floor',async()=>{
 const {spawnsByDistance,LEVEL_STEP}=await import('../../core/src/spawn-index');
 const list=new Map([[272,[{x:3108,z:3356,level:1}]],[273,[{x:3097,z:3366,level:0},{x:3100,z:3350,level:1}]]]);
 const manor={x:3100,z:3350,level:0};
 expect(spawnsByDistance(272,manor,list)).toEqual([{x:3108,z:3356,level:1}]);
 expect(spawnsByDistance(273,manor,list).map(t=>t.level)).toEqual([0,1]);
 // From upstairs the same-floor spawn comes first unless the ground one is more than LEVEL_STEP tiles nearer.
 expect(spawnsByDistance(273,{...manor,level:1},list).map(t=>t.level)).toEqual([1,0]);
 const far=new Map([[275,[{x:3097,z:3366,level:0},{x:3097+LEVEL_STEP+1,z:3366,level:1}]]]);
 expect(spawnsByDistance(275,{x:3097,z:3366,level:1},far).map(t=>t.level)).toEqual([0,1]);
});

test('a bow and arrows let the Ranged level count against an animal, and the plan asks for the kit',async()=>{
 const {killStyle,rangedKit,BOWS,ARROWS_PER_KILL}=await import('../../core/src/gather');
 expect(killStyle(2136,6,1)).toBeNull();            // bear, Attack 6, no kit
 expect(killStyle(2136,6,97)).toBe('ranged');       // bear, Ranged 97 with a kit
 expect(killStyle(2134,6,97)).toBe('ranged');       // a giant rat dies to anyone, but a bow account's bow fires anyway: its arrows are budgeted
 expect(killStyle(2134,6,1)).toBe('melee');         // bare hands with no kit
 expect(killStyle(2136,22,97)).toBe('ranged');      // the bow when Ranged is the higher level: melee is bare-handed
 expect(killStyle(2136,68,97)).toBe('ranged');      // UnderMyKilt live: Attack 68, Ranged 97, a bow in the bank
 expect(killStyle(2136,70,40)).toBe('melee');       // melee when Attack is the higher level and beats the animal
 // A series of goblin kills for their mail takes the bow when Ranged beats Attack, and melee without a kit.
 expect(killStyle(288,6,97)).toBe('ranged');expect(killStyle(288,6,1)).toBe('melee');expect(killStyle(288,40,30)).toBe('melee');
 const {arrowsFor,killAttempts:attempts}=await import('../../core/src/gather');
 expect(arrowsFor(288,3)).toBe(2*attempts(288,3));expect(arrowsFor(2136,1)).toBe(6);
 // The arrow kind owned in the greatest number: UnderMyKilt's 21 bronze over 19 iron.
 expect(rangedKit([{id:841,count:1},{id:884,count:19},{id:882,count:21}])).toEqual({bow:841,arrows:882});
 expect(rangedKit([{id:841,count:1},{id:884,count:19}])).toEqual({bow:841,arrows:884});
 expect(rangedKit([{id:841,count:1},{id:882,count:3}])).toBeNull();   // too few arrows
 expect(rangedKit([{id:884,count:50}])).toBeNull();                   // no bow
 expect(BOWS).toContain(841);expect(ARROWS_PER_KILL).toBeGreaterThan(0);
 // Every-kill drops get a few misses' worth of attempts; goblin mail at 5 in 128 gets half again its expected kills.
 const {killAttempts}=await import('../../core/src/gather');
 expect(killAttempts(2132,1)).toBe(5);
 expect(killAttempts(288,3)).toBe(Math.ceil(3/(5/128)*1.5)+3);
 const bearSpawn=(id:number)=>id===2136?[{x:2500,z:3160,level:0}]:[];
 const lumbridge={x:3222,z:3218,level:0};
 expect(gatherPlan([{id:2136,count:1}],lumbridge,()=>[],()=>Infinity,bearSpawn,6,97).gathers).toEqual([{id:2136,count:1,how:'kill',kit:'ranged'}]);
 expect(gatherPlan([{id:2136,count:1}],lumbridge,()=>[],()=>Infinity,bearSpawn,6,1).still).toEqual([{id:2136,count:1}]);
});

test('a spawn across the Karamja water ranks a sea farther',async()=>{
 const {spawnsByDistance,onKaramja,SEA}=await import('../../core/src/spawn-index');
 const musaPoint={x:2796,z:3165,level:0};
 expect(onKaramja(musaPoint)).toBe(true);expect(onKaramja({x:2684,z:3318})).toBe(false);
 const list=new Map([[2347,[{x:2934,z:3286,level:0},{x:2684,z:3318,level:0}]]]);
 // From Musa Point both hammer spawns lie across the water: the nearer by straight line still comes first.
 expect(spawnsByDistance(2347,musaPoint,list)[0]).toEqual({x:2934,z:3286,level:0});
 // From the Karamja shore a spawn on the island beats one on the mainland that is nearer by straight line.
 const list2=new Map([[1917,[{x:2970,z:3150,level:0},{x:2800,z:3180,level:0}]]]);
 expect(spawnsByDistance(1917,{x:2940,z:3150,level:0},list2)[0]).toEqual({x:2800,z:3180,level:0});
 expect(SEA).toBe(1000);
});

test('a dye is a recipe: its ingredients are planned first, its dialogue step follows, and its coins are counted',async()=>{
 const {NPC_SOURCES,COMBINE_SOURCES,PICK_SOURCES}=await import('../../core/src/gather');
 const draynor={x:3092,z:3243,level:0};
 const spawns=(id:number)=>id===1951?[{x:3267,z:3371,level:0}]:[];           // redberries lie near Varrock
 const seller=(id:number)=>id===1957?300:Infinity;                           // onions from Hudo's shop
 const plan=gatherPlan([{id:1769,count:1},{id:1767,count:1}],draynor,spawns,seller,()=>[],6,1,()=>[]);
 expect(plan.gathers).toEqual([
  {id:1951,count:3,how:'spawn'},          // red dye's berries
  {id:1763,count:1,how:'npc'},            // red dye at Aggie
  {id:1765,count:1,how:'npc'},            // yellow dye at Aggie (onions come from the shop)
  {id:1769,count:1,how:'combine'},        // orange = red on yellow
  {id:1793,count:2,how:'npc'},            // 2 woad leaves from Wyson
  {id:1767,count:1,how:'npc'},            // blue dye at Aggie
 ]);
 expect(plan.still).toEqual([{id:1957,count:2}]);
 expect(plan.coins).toBe(5+5+20+5);
 expect(NPC_SOURCES[1763]!.needs).toEqual([{id:1951,count:3}]);expect(COMBINE_SOURCES[1769]).toEqual([1763,1765]);expect(COMBINE_SOURCES[1552]).toEqual([327,1573]);expect(PICK_SOURCES[1957]!.loc).toBe(3366);
 // A plant nearer than any seller is picked.
 const picked=gatherPlan([{id:1957,count:2}],{x:2600,z:3000,level:0},()=>[],()=>Infinity,()=>[],6,1,()=>[{x:2581,z:2968,level:0}]);
 expect(picked.gathers).toEqual([{id:1957,count:2,how:'pick'}]);
});

test('Prince Ali: soft clay is clay on water, clay is mined with a pickaxe, ashes come from a lit log',async()=>{
 const {MINE_SOURCES,BURN_SOURCES,COMBINE_SOURCES,BRONZE_PICKAXE,TINDERBOX,LOGS}=await import('../../core/src/gather');
 const draynor={x:3092,z:3243,level:0};
 const spawns=(id:number)=>id===LOGS?[{x:3089,z:3265,level:0}]:[];           // logs lie in Draynor
 const seller=(id:number)=>id===1929?250:Infinity;                           // water buckets at Shantay's
 const plan=gatherPlan([{id:1761,count:1},{id:592,count:1}],draynor,spawns,seller,()=>[],6,1,()=>[]);
 expect(plan.gathers).toEqual([
  {id:434,count:1,how:'mine'},            // clay from the Varrock south-west mine, 128 tiles off
  {id:1929,count:1,how:'use'},            // the water from a Lumbridge castle fountain, 129 tiles off
  {id:1761,count:1,how:'combine'},        // clay on the bucket of water
  {id:LOGS,count:1,how:'spawn'},          // the ashes' logs
  {id:592,count:1,how:'burn'},
 ]);
 expect(plan.still).toEqual([{id:1925,count:1}]); // the empty bucket is bought
 expect(plan.tools).toEqual([{id:BRONZE_PICKAXE,count:1},{id:TINDERBOX,count:1}]);
 expect(COMBINE_SOURCES[1761]).toEqual([434,1929]);
 expect(MINE_SOURCES[434]!.locs).toEqual([2108,2109]);expect(MINE_SOURCES[434]!.tiles.length).toBe(23);
 expect(MINE_SOURCES[434]!.tiles.some(t=>t.x>=2937&&t.x<=2943&&t.z>=3282&&t.z<=3285)).toBe(false); // the Crafting Guild's
 // Doric's ores from the Falador bank: three mines, one pickaxe; the iron rocks ask Mining 15.
 const doric=gatherPlan([{id:434,count:6},{id:436,count:4},{id:440,count:2}],{x:2946,z:3368,level:0},()=>[],()=>Infinity,()=>[],6,1,()=>[]);
 expect(doric.gathers).toEqual([{id:434,count:6,how:'mine'},{id:436,count:4,how:'mine'},{id:440,count:2,how:'mine'}]);
 expect(doric.tools).toEqual([{id:BRONZE_PICKAXE,count:1}]);
 expect(MINE_SOURCES[440]!.level).toBe(15);expect(MINE_SOURCES[436]!.level).toBe(1);
 expect(BURN_SOURCES[592]!.logs).toBe(LOGS);
 // Witch's Potion: burnt meat is cooked meat on a fire of gathered logs; the cooked meat lies in the Barbarian hall.
 const hetty=gatherPlan([{id:1957,count:1},{id:221,count:1},{id:2146,count:1}],{x:2655,z:3283,level:0},(id)=>id===LOGS?[{x:3089,z:3265,level:0}]:id===2142?[{x:3077,z:3441,level:0}]:[],(id)=>id===221?400:id===1957?300:Infinity,()=>[],6,1,()=>[{x:2600,z:3300,level:0}]);
 expect(hetty.gathers).toEqual([{id:1957,count:1,how:'pick'},{id:LOGS,count:1,how:'spawn'},{id:2142,count:1,how:'spawn'},{id:2146,count:1,how:'burn'}]);
 expect(hetty.still).toEqual([{id:221,count:1}]);
 expect(hetty.tools).toEqual([{id:TINDERBOX,count:1}]);
 // A clay seller nearer than any rock keeps clay in the shop plan.
 expect(gatherPlan([{id:434,count:1}],draynor,()=>[],()=>50).still).toEqual([{id:434,count:1}]);
});

test('Family Crest substitutes regular 3-dose antipoison when 4-dose bottles are unbanked',async()=>{
 const {crestAntipoisonNeeds}=await import('../src/quest/sweep');
 const base=needs(presetFor('crest'),false,'crest');
 expect(plan(crestAntipoisonNeeds(base,[],[]),[],[]).missing).toContainEqual({id:175,count:2});
 expect(plan(crestAntipoisonNeeds(base,[],[{id:2446,count:2}]),[],[{id:2446,count:2}]).withdraw).toContainEqual({id:2446,count:2});
 expect(plan(crestAntipoisonNeeds(base,[],[{id:175,count:1}]),[],[{id:175,count:1}]).missing).toContainEqual({id:175,count:1});
 // From journal stage 10 Johnathon has his: one is enough.
 expect(crestAntipoisonNeeds(base,[],[{id:175,count:1}],10).get(175)).toBe(1);
 expect(crestAntipoisonNeeds(base,[],[{id:175,count:1}],9).get(175)).toBe(2);
});

test('The Dig Site packs an owned pair of leather gloves and boots for the level-1 opal dig and buys none',async()=>{
 const {digOpalKitNeeds,upcomingQuestNeeds}=await import('../src/quest/sweep-plan');
 const base=needs(presetFor('dig'),false,'dig');
 expect(base.has(1059)||base.has(1061)).toBe(false);
 const kit=[{id:1059,count:1},{id:1061,count:1}];
 expect(plan(digOpalKitNeeds(base,[],kit),[],kit).withdraw).toEqual(expect.arrayContaining(kit));
 expect(digOpalKitNeeds(base,[],[{id:1059,count:1}])).toEqual(base);
 const wornBoots=digOpalKitNeeds(base,[],[{id:1059,count:1}],[{id:1061,count:1}]);
 expect(wornBoots.get(1059)).toBe(1);expect(wornBoots.has(1061)).toBe(false);
 expect(upcomingQuestNeeds('dig',[],kit).get(1061)).toBe(1);
});

test("The Knight's Sword stages the water and the dish of its pie, and an owned pie as it is",async()=>{
 // The redberries come from Wydin beside the range: a sweep that stages them walks to Port Sarim before Varrock.
 const {squirePieNeeds}=await import('../src/quest/sweep-plan');
 const base=needs(presetFor('squire'),false,'squire');
 expect(base.get(2325)).toBe(1);
 const parts=squirePieNeeds(base,[],[]);
 for(const id of [2325,2321,1951,1933])expect(parts.has(id)).toBe(false);
 expect([parts.get(1929),parts.get(2313),parts.get(995)]).toEqual([1,1,(base.get(995)??0)+52]);
 const berries=squirePieNeeds(base,[],[{id:1951,count:3}]);
 expect([berries.get(1951),berries.has(1933)]).toEqual([1,false]);
 const raw=squirePieNeeds(base,[],[{id:2321,count:1}]);
 expect([raw.get(2321),raw.has(2325),raw.has(2313)]).toEqual([1,false,false]);
 expect(squirePieNeeds(base,[{id:2325,count:1}],[])).toEqual(base);
 expect(squirePieNeeds(base,[],[{id:2325,count:1}])).toEqual(base);
 // Before the bank is read the pie stays the need, so the bank pass finds a banked pie.
 expect(squirePieNeeds(base,[],null)).toEqual(base);
 expect(squirePieNeeds(base,[{id:2321,count:1}],null).get(2321)).toBe(1);
 const noPie=new Map(base);noPie.delete(2325);
 expect(squirePieNeeds(noPie,[],[])).toEqual(noPie);
});

test('Scorpion stages an owned antipoison or one shop bottle and confirms each poison cure before the next sting',async()=>{
 const {scorpionAntipoisonNeeds,shopPlan}=await import('../src/quest/sweep');
 const {watchScorpionPoison}=await import('../../../scripts/generated/quest-scorpion');
 expect(typeof scorpionAntipoisonNeeds).toBe('function');
 const base=scorpionBarcrawlNeeds(needs(presetFor('scorpion'),false,'scorpion'),0);
 const need=scorpionAntipoisonNeeds(base,[],[]);
 expect(plan(need,[],[]).missing).toContainEqual({id:175,count:1});
 for(const id of [2446,175,177,179,2448,181,183,185]){
  const owned=scorpionAntipoisonNeeds(need,[],[{id,count:2}]);
  expect(plan(owned,[],[{id,count:2}]).withdraw).toContainEqual({id,count:1});
  expect(plan(owned,[{id,count:1}],[]).missing.some(i=>[2446,175,177,179,2448,181,183,185].includes(i.id))).toBe(false);
 }
 const items=JSON.parse(readFileSync(new URL('../../../knowledge/items.json',import.meta.url),'utf8'));
 const shops=shopPlan([{id:175,count:1}],{x:3185,z:3440,level:0},id=>items.find((i:any)=>i.id===id),nearestSeller);
 expect(shops.buys.map(i=>({id:i.id,count:i.count}))).toEqual([{id:175,count:1}]);
 expect(shops.unsold).toEqual([]);expect(shops.coins).toBe(964);
 let tick=0,poisons=0,callback=()=>{},held=175,change=true,used:number[]=[],logs:unknown[]=[];
 const io:Parameters<typeof watchScorpionPoison>[0]={
  onTick:cb=>{callback=cb;return()=>{callback=()=>{};};},
  poisoned:()=>poisons,
  inventory:()=>held?[{id:held,slot:7,count:1}]:[],
  use:async slot=>{used.push(slot);},
  wait:async(ok,ticks)=>{for(let i=0;i<ticks;i++){tick++;callback();if(change&&i===1)held=held===175?177:held===177?179:229;if(ok())return true;}return false;},
  log:row=>{logs.push(row);},
 };
 const guard=watchScorpionPoison(io);
 callback();expect(used).toEqual([]);
 poisons++;callback();callback();await guard.pending();
 expect(used).toEqual([7]);expect(held).toBe(177);expect(guard.failure()).toBeUndefined();
 expect(logs).toEqual([{item:175,next:177,slot:7,observed:true}]);
 callback();await guard.pending();expect(used).toHaveLength(1);
 poisons++;callback();await guard.pending();expect(held).toBe(179);expect(used).toHaveLength(2);
 change=false;poisons++;callback();await guard.pending();
 expect(guard.failure()).toContain('dose change unobserved');expect(tick).toBeLessThanOrEqual(20);
 const failedUses=used.length;callback();await guard.pending();expect(used).toHaveLength(failedUses);
 await guard.stop();
 held=0;const empty=watchScorpionPoison(io);poisons++;callback();await empty.pending();
 expect(empty.failure()).toContain('missing usable antipoison');await empty.stop();
});

test('Scorpion entry protection observes one dose in its original slot without a poisoning message',async()=>{
 const {watchScorpionPoison}=await import('../../../scripts/generated/quest-scorpion');
 let callback=()=>{},held=175,tick=0;
 const used:number[]=[],logs:unknown[]=[];
 const guard=watchScorpionPoison({
  onTick:cb=>{callback=cb;return()=>{callback=()=>{};};},poisoned:()=>0,
  inventory:()=>[{id:held,slot:7,count:1}],
  use:async slot=>{used.push(slot);},
  wait:async(ok,ticks)=>{for(let i=0;i<ticks;i++){tick++;callback();if(i===1)held=177;if(ok())return true;}return false;},
  log:row=>{logs.push(row);},
 });
 try{
  await Promise.all([guard.protect(),guard.protect()]);
  callback();await guard.pending();
  expect(used).toEqual([7]);expect(held).toBe(177);expect(tick).toBe(2);
  expect(logs).toEqual([{item:175,next:177,slot:7,observed:true}]);
  expect(guard.failure()).toBeUndefined();
 }finally{await guard.stop();}
});

test('Scorpion buys its missing Jiminua cure from Varrock, Yanille or Ardougne south bank with both fares withdrawn',async()=>{
 const {fares,shopCoinTake,travelDistance,FAR_SELLER,buyFromShops}=await import('../src/quest/sweep');
 const items=JSON.parse(readFileSync(new URL('../../../knowledge/items.json',import.meta.url),'utf8'));
 for(const entry of [{x:3185,z:3438,level:0},{x:2612,z:3093,level:0},{x:2655,z:3283,level:0}]){
  const shop=shopPlan([{id:175,count:1}],entry,id=>items.find((i:any)=>i.id===id),nearestSeller);
  expect(shop.buys).toMatchObject([{id:175,count:1,npcId:560,tile:{x:2767,z:3122,level:0}}]);
  expect(travelDistance(entry,shop.buys[0]!.tile)).toBeGreaterThan(FAR_SELLER);
  const extra=fares(entry,[shop.buys[0]!.tile,presetFor('scorpion').position],undefined,shop.buys);
  expect(extra).toBe(60);
  const withdrawals=plan(new Map([[995,268]]),[],[{id:995,count:1292}]).withdraw;
  withdrawals[0]!.count+=shopCoinTake(shop.coins+extra,0,withdrawals[0]!.count,268);
  expect(withdrawals).toEqual([{id:995,count:1292}]);
  let tick=0,coins=withdrawals[0]!.count,bottle=false,land=true;
  const player={worldX:entry.x,worldZ:entry.z,level:0},listeners=new Set<()=>void>(),boats:string[]=[];
  const state=()=>({player,inventory:[{id:995,count:coins},...(bottle?[{id:175,count:1}]:[])],
   nearbyNpcs:Math.max(Math.abs(player.worldX-2767),Math.abs(player.worldZ-3122))<=5?[{id:560,distance:1}]:[],
   shop:{isOpen:true,shopItems:[{id:175,count:1}]}});
  const s={sdk:{getState:state,getSkill:()=>({level:50})},tick:()=>tick,
   onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},bot:{
    openShop:async()=>({success:true}),buyFromShop:async()=>{bottle=true;coins-=288;},closeShop:async()=>{},
   }} as unknown as Session;
  const deps:PathDeps={pos:()=>({x:player.worldX,z:player.worldZ,level:player.level}),onTick:s.onTick,locs:()=>[],
   interactLoc:()=>{throw Error('unexpected interaction');},plan:(level,from,to)=>{
    const path=findLongPath(level,from.x,from.z,to.x,to.z);
    if((from.x!==to.x||from.z!==to.z)&&(to.x===2767&&to.z===3122||to.x===2790&&to.z===3160)){
     const end=path.at(-1);expect(end&&Math.max(Math.abs(end.x-to.x),Math.abs(end.z-to.z))).toBeLessThanOrEqual(1);
    }
    return path;
   },
   walk:(x,z)=>{player.worldX=x;player.worldZ=z;}};
  const world={route:()=>{throw Error('Jiminua journey must use its bounded itinerary');},blockedDoors:()=>[]};
  const route=(async(_s,legs)=>{
   const leg=legs[0]!;if(leg.kind!=='travel')throw Error('expected boat');boats.push(leg.travel.id);
   if(land){coins-=leg.travel.coins;player.worldX=leg.to.x;player.worldZ=leg.to.z;player.level=leg.to.level;}
   return{ok:true,ticks:1};
  }) as typeof import('../../core/src/walk').walkRoute;
  const approach:typeof reachStart=(s,w,to,quest)=>reachStart(s,w,to,quest,async()=>deps,route);
  const timer=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
  try{
   expect(await buyFromShops(s,world,shop.buys,true,approach)).toBeNull();
   expect(bottle).toBe(true);expect(coins).toBe(1292-30-288);
   expect(boats).toEqual([entry.x>=2950?'npc:captain_tobias:karamja-musa-point@3028,3216':'npc:captain_barnaby:brimhaven@2679,3275']);
   // Reuse the same declared island exit that reachStart takes before heading to Thormac.
   await reachStart(s,world,{x:2683,z:3271,level:0},'scorpion',async()=>deps,route);
   expect(boats.at(-1)).toBe('npc:customs_officer:ardougne@2772,3231');expect(coins).toBe(1292-60-288);
   expect(Math.max(Math.abs(player.worldX-2683),Math.abs(player.worldZ-3271))).toBeLessThanOrEqual(8);
   Object.assign(player,{worldX:entry.x,worldZ:entry.z});bottle=false;coins=59;boats.length=0;
   await expect(buyFromShops(s,world,shop.buys,true,approach)).rejects.toThrow('missing 995:60');
   expect(boats).toEqual([]);
   coins=1292;land=false;
   await expect(buyFromShops(s,world,shop.buys,true,approach)).rejects.toThrow('arrival/fare unobserved');
   expect(bottle).toBe(false);
  }finally{timer();}
  // The exception is one cure at this keeper on these supported mainland entries.
  expect(fares(entry,[],undefined,[])).toBe(0);
  expect(fares(entry,[],undefined,[{...shop.buys[0]!,count:2}])).toBe(0);
  Object.assign(player,{worldX:entry.x,worldZ:entry.z});bottle=false;coins=1292;
  expect(await buyFromShops(s,world,[{...shop.buys[0]!,id:590}],true,approach)).toContain('no seller within 800 tiles');
  Object.assign(player,{worldX:2644,worldZ:3680});
  expect(fares({x:2644,z:3680,level:0},[],undefined,shop.buys)).toBe(0);
  expect(await buyFromShops(s,world,shop.buys,true,approach)).toContain('no seller within 800 tiles');
 }
},30000);

test('Scorpion leaves the Magic Guild upper floor for the Yanille entry before the Jiminua cure journey',async()=>{
  const {scorpionCureExit,scorpionCureJourney,MAGIC_GUILD_EAST_OUTSIDE,inMagicGuild}=await import('../src/quest/sweep-plan');
  const cure={id:175,count:1,npcId:560,tile:{x:2767,z:3122,level:0}};
  // Route run 48216282627 seed 7: runes from the Magic Store owner left the account at 2595,3088,1.
  const upstairs={x:2595,z:3088,level:1};
  expect(scorpionCureJourney(upstairs,cure)).toBeNull();
  expect(scorpionCureExit(upstairs)).toEqual(MAGIC_GUILD_EAST_OUTSIDE);
  expect(inMagicGuild(MAGIC_GUILD_EAST_OUTSIDE)).toBe(false);
  expect(scorpionCureJourney(scorpionCureExit(upstairs)!,cure)).toBe('ardougne');
  expect(scorpionCureExit({x:2590,z:3088,level:2})).toEqual(MAGIC_GUILD_EAST_OUTSIDE);
  // The guild ground floor and every other tile already start (or never start) the journey without an exit walk.
  expect(scorpionCureExit({x:2590,z:3088,level:0})).toBeNull();
  expect(scorpionCureExit({x:2655,z:3283,level:0})).toBeNull();
  expect(scorpionCureExit({x:2655,z:3283,level:1})).toBeNull();
});

test("Gertrude's seasoned sardine is doogle leaves from the spawn by her house on a sardine bought from Gerrant",()=>{
 const gertrude={x:3150,z:3410,level:0};
 const spawns=(id:number)=>id===1573?[{x:3152,z:3401,level:0}]:[];
 const seller=(id:number)=>id===327?190:Infinity;
 const plan=gatherPlan([{id:1552,count:1}],gertrude,spawns,seller,()=>[],12,1,()=>[]);
 expect(plan.gathers).toEqual([{id:1573,count:1,how:'spawn'},{id:1552,count:1,how:'combine'}]);
 expect(plan.still).toEqual([{id:327,count:1}]);
});

test('bound for Rimmington, the eye of newt comes from Betty in Port Sarim, not Taverley or Gu\'Tanoth',async()=>{
 const {sellersByTravel}=await import('../src/quest/sweep');
 const ardougne={x:2655,z:3283,level:0},hetty={x:2966,z:3206,level:0};
 const sellers=[{npc:'Ogre merchant',tile:{x:2528,z:3048,level:0}},{npc:'Jatix',tile:{x:2899,z:3427,level:0}},{npc:'Betty',tile:{x:3012,z:3259,level:0}}];
 expect(sellersByTravel(sellers,ardougne).map(s=>s.npc)).toEqual(['Ogre merchant','Jatix','Betty']);
 expect(sellersByTravel(sellers,ardougne,hetty).map(s=>s.npc)).toEqual(['Betty','Jatix','Ogre merchant']);
});

test('bound for Irena past the Shantay Pass, waterskins come from Shantay, not the Bedabin Nomads behind the gate',async()=>{
 const {sellersByTravel,inKharidDesert}=await import('../src/quest/sweep');
 const irena={x:3303,z:3112,level:0},shantay={x:3304,z:3123,level:0},nomad={x:3159,z:3042,level:0};
 expect(inKharidDesert(irena)).toBe(true);expect(inKharidDesert(nomad)).toBe(true);expect(inKharidDesert(shantay)).toBe(false);
 const sellers=[{npc:'Bedabin Nomad',tile:nomad},{npc:'Bedabin Nomad',tile:{x:3176,z:3043,level:0}},{npc:'Shantay',tile:shantay}];
 for(const at of [{x:2618,z:3332,level:0},{x:3271,z:3167,level:0}]){
  expect(sellersByTravel(sellers,at,irena)[0]!.npc).toBe('Shantay');
  expect(sellersByTravel(sellers,at)[0]!.npc).toBe('Shantay');
 }
 // Inside the desert, a desert seller costs no pass.
 expect(sellersByTravel(sellers,{x:3170,z:3040,level:0})[0]!.npc).toBe('Bedabin Nomad');
});

test('desertrescue stages a Shantay pass for an account north of the gate, and none for one already in the desert',async()=>{
 const {questTravelItems,presetFor,SHANTAY_PASS}=await import('../src/quest/sweep');
 const start=presetFor('desertrescue').position;
 expect(SHANTAY_PASS).toBe(1854);
 expect(questTravelItems('desertrescue',{x:3185,z:3436,level:0},start)).toEqual([{id:1854,count:1}]);
 expect(questTravelItems('desertrescue',{x:3302,z:3123,level:0},start)).toEqual([{id:1854,count:1}]);
 expect(questTravelItems('desertrescue',{x:3300,z:3110,level:0},start)).toEqual([]);
 expect(questTravelItems('cook',{x:3185,z:3436,level:0},start)).toEqual([]);
});

test('bound for Doric, a Big Wolf account buys its pickaxe from Bob on foot, not Arhein past the refused 2855,3430 step',async()=>{
 const {sellersByTravel,eastOfArdougne}=await import('../src/quest/sweep');
 const bank={x:2946,z:3368,level:0},doric={x:2951,z:3450,level:0},weak={skills:{attack:1,strength:1,defence:1,hitpoints:10}};
 const sellers=sellersByDistance('bronze_pickaxe',bank);
 // The rejected leg: Arhein's detour is the least, and the way back from Catherby takes both boats.
 const arhein=sellersByTravel(sellers,bank,doric)[0]!;
 expect(arhein).toMatchObject({npc:'Arhein',tile:{x:2803,z:3430,level:0}});
 expect(eastOfArdougne(arhein.tile,doric,weak)).toBe(true);
 // The valid leg: Bob in Lumbridge, reached and left by the Falador road with no boat.
 const bob=sellersByTravel(sellers,bank,doric,weak)[0]!;
 expect(bob).toMatchObject({npc:'Bob',tile:{x:3232,z:3203,level:0}});
 expect(eastOfArdougne(bank,bob.tile,weak)||eastOfArdougne(bob.tile,doric,weak)).toBe(false);
 expect(sellersByTravel(sellers,bank,doric,{skills:{attack:90,strength:90,defence:90,hitpoints:82}})[0]!.npc).toBe('Arhein');
});

test('plant tiles come from the knowledge and rank by distance',async()=>{
 const {locsByDistance,pickableTiles}=await import('../../core/src/spawn-index');
 const m=new Map([[3366,[{x:2581,z:2984,level:0},{x:2583,z:2981,level:0}]]]);
 expect(locsByDistance(3366,{x:2584,z:2980,level:0},m)[0]).toEqual({x:2583,z:2981,level:0});
 expect(pickableTiles(3366).length).toBeGreaterThan(0);   // onions
 expect(pickableTiles(1161).length).toBeGreaterThan(0);   // cabbages
 expect(pickableTiles(999999)).toEqual([]);
});

test('the way down from an upstairs shop is the nearest descending transport, and the tile beneath when there is none',async()=>{
 const {wayDown}=await import('../src/quest/sweep');
 const t=(name:string,from:{x:number;z:number;level:number},to:{x:number;z:number;level:number})=>({locName:name,option:'op1',from,to,exact:false,src:'',toSrc:'',handler:''}) as any;
 // Hudo's counter on the Grand Tree's first floor: the ladder at 2466,3495 (knowledge/transports.json), not the wall
 // beneath; a ladder up, one on another floor and one 100 tiles away do not count.
 const transports=[t('ladder',{x:2466,z:3495,level:1},{x:2466,z:3495,level:0}),t('grandtree_laddermiddle',{x:2466,z:3495,level:1},{x:2466,z:3495,level:2}),
  t('ladder',{x:2466,z:3495,level:2},{x:2466,z:3495,level:1}),t('stairs',{x:2549,z:3508,level:1},{x:2549,z:3508,level:0})];
 expect(wayDown(transports,{x:2449,z:3508,level:1})).toEqual({x:2466,z:3495,level:0});
 expect(wayDown([],{x:2449,z:3508,level:1})).toEqual({x:2449,z:3508,level:0});
});

test('arrows stack in the slot count, and a destination east of Ardougne adds the boat fares to the coin budget',async()=>{
 const {slotsFor,fares,BOAT_FARES}=await import('../src/quest/sweep');
 // 238 bronze arrows with none in the pack: one slot; a pack stack of them: none.
 expect(slotsFor([{id:882,count:238}],[])).toBe(1);
 expect(slotsFor([{id:882,count:217}],[{id:882,count:21}])).toBe(0);
 const ardougne={x:2655,z:3283,level:0},wyson={x:3027,z:3379,level:0},aggie={x:3086,z:3259,level:0},hudo={x:2448,z:3509,level:1};
 expect(fares(ardougne,[wyson,aggie])).toBe(BOAT_FARES);
 expect(fares(ardougne,[hudo])).toBe(0);
 expect(fares({x:3092,z:3243,level:0},[wyson,aggie])).toBe(0);
});

test('a strike spell kit is the strongest strike the runes allow, and the highest level that beats the animal picks the style',async()=>{
 const {magicKit,castsFor,castsPerKill,killStyle,gatherPlan,killAttempts}=await import('../../core/src/gather');
 // TheFullMonty: Magic 99, a staff of fire, 500 air and 500 mind runes: Fire Strike at 2 air and 1 mind a cast.
 const monty=[{id:1387,count:1},{id:556,count:500},{id:558,count:500}];
 expect(magicKit(monty,99)).toEqual({staff:1387,component:'magic:fire_strike',level:13,maxhit:8,runes:{558:1,556:2}});
 // Without the staff the fire runes are missing: Wind Strike from air and mind alone; nothing below six casts' worth.
 expect(magicKit([{id:556,count:500},{id:558,count:500}],99)?.component).toBe('magic:wind_strike');
 expect(magicKit([{id:556,count:5},{id:558,count:5}],99)).toBeNull();
 // A fight asks only for one more kill's casts: two mind runes and four air still cast Fire Strike with the staff.
 expect(magicKit([{id:1387,count:1},{id:556,count:4},{id:558,count:2}],99,2)?.component).toBe('magic:fire_strike');
 expect(magicKit([{id:1387,count:1},{id:556,count:4},{id:558,count:2}],99)).toBeNull();
 expect(magicKit(monty,12)?.component).toBe('magic:wind_strike');
 // A seller covers the runes the account lacks: fire runes owned, air and mind from a shop.
 expect(magicKit([{id:554,count:150}],29,6,id=>id===556||id===558)).toEqual({staff:undefined,component:'magic:fire_strike',level:13,maxhit:8,runes:{558:1,554:3,556:2}});
 expect(magicKit([],5,6,id=>id===556||id===558)?.component).toBe('magic:wind_strike');
 expect(magicKit([],29,6,()=>false)).toBeNull();
 // Attack 69 with Strength 1 and Ranged 1 does not beat a goblin series bare-handed; Magic 99 does. A rat is the staff's
 // kill too: a wielded staff with autocast casts on every attack, so its runes are budgeted.
 expect(killStyle(288,69,1,1,1)).toBeNull();
 expect(killStyle(288,69,1,99,1)).toBe('magic');
 expect(killStyle(2134,69,1,99,1)).toBe('magic');expect(killStyle(2134,69,1,1,1)).toBe('melee');
 expect(killStyle(2136,68,97,99,68)).toBe('magic');
 expect(killStyle(2136,68,97,1,68)).toBe('ranged');
 // Casts: the series' mean plus two standard deviations at the server's hit chance, Magic 1 by default. 119 goblin
 // attempts (5 hitpoints) take 392 Fire Strikes or 1,116 Wind Strikes; Magic 99 needs 244 Fire Strikes. One bear (27)
 // takes 26 Fire Strikes at Magic 1 and 12 at Magic 99, a chicken (3) 4, a giant rat (5) 9.
 expect(killAttempts(288,3)).toBe(119);
 expect(castsFor(288,3,8)).toBe(392);expect(castsFor(288,3,2)).toBe(1116);expect(castsFor(288,3,8,99)).toBe(244);
 expect(castsFor(2136,1,8)).toBe(26);expect(castsFor(2136,1,8,99)).toBe(12);expect(castsFor(2138,1,8)).toBe(4);expect(castsFor(2134,1,8)).toBe(9);
 // A chance drop's fight asks one goblin's mean casts, not the series' (one goblin mail: a series of casts planned, three a fight).
 expect(castsPerKill(288,8)).toBe(3);expect(castsPerKill(288,8,99)).toBe(2);expect(castsFor(288,1,8)).toBe(149);expect(castsFor(288,1,8)).toBeGreaterThan(100);
 const plan=gatherPlan([{id:288,count:3}],{x:3014,z:3204,level:0},()=>[],()=>Infinity,undefined,69,1,undefined,99,1);
 expect(plan.gathers).toEqual([{id:288,count:3,how:'kill',kit:'magic'}]);
});

test('a kill series keeps to dense spawn clusters',async()=>{
 const {denseSpawns,killSpawns}=await import('../../core/src/gather');
 const goblins=killSpawns(288),dense=denseSpawns(goblins);
 const near=(x:number,z:number,list:readonly {x:number;z:number}[])=>list.some(t=>Math.max(Math.abs(t.x-x),Math.abs(t.z-z))<=5);
 // Lumbridge, Port Sarim and the Goblin Village stay; the lone goblins east of Varrock go.
 expect(near(3250,3240,dense)).toBe(true);expect(near(3004,3201,dense)).toBe(true);expect(near(2955,3500,dense)).toBe(true);
 expect(near(3259,3338,goblins)).toBe(true);expect(near(3259,3338,dense)).toBe(false);expect(near(3311,3375,dense)).toBe(false);
});

test('an imp series takes every bead colour still short, and a kill of another animal takes only its own drop',async()=>{
 const {sharedDrops,KILL_SOURCES,killAttempts,denseSpawns,killSpawns}=await import('../../core/src/gather');
 // The four beads (imp.rs2) come from the same imps: a red bead lying by a black-bead kill is picked up.
 for(const id of [1470,1472,1474,1476]){expect(KILL_SOURCES[id]?.npcs).toEqual([708]);expect(KILL_SOURCES[id]?.chance).toBeCloseTo(5/128);}
 expect(killAttempts(1470,1)).toBe(42);
 const gathers=[{id:1470,count:1,how:'kill' as const},{id:1472,count:1,how:'kill' as const},{id:1474,count:1,how:'kill' as const},{id:288,count:1,how:'kill' as const}];
 const targets=new Map(gathers.map(g=>[g.id,g.count]));
 const held=(id:number)=>id===1474?1:0;
 expect(sharedDrops(gathers,gathers[0]!,held,targets)).toEqual([1470,1472]);   // white already held, goblin mail is another animal
 expect(sharedDrops(gathers,gathers[1]!,held,targets)).toEqual([1472,1470]);
 expect(sharedDrops(gathers,gathers[3]!,held,targets)).toEqual([288]);
 // Imps cluster north of Yanille and on Karamja.
 const dense=denseSpawns(killSpawns(1470));
 expect(dense.some(t=>Math.max(Math.abs(t.x-2605),Math.abs(t.z-3125))<=20)).toBe(true);
});

test('a cabbage is picked from a field nearer than any seller',async()=>{
 const {gatherPlan,PICK_SOURCES}=await import('../../core/src/gather');
 const {locsByDistance}=await import('../../core/src/spawn-index');
 expect(PICK_SOURCES[1965]?.loc).toBe(1161);
 // From the Falador east bank a cabbage field lies within 100 tiles; Hudo's shop in the Grand Tree is 470 away.
 const falador={x:3013,z:3355,level:0};
 expect(Math.max(Math.abs(locsByDistance(1161,falador)[0]!.x-falador.x),Math.abs(locsByDistance(1161,falador)[0]!.z-falador.z))).toBeLessThan(100);
 expect(gatherPlan([{id:1965,count:1}],falador,()=>[],()=>470).gathers).toEqual([{id:1965,count:1,how:'pick'}]);
});

test('Tourist Trap shares one owned melee weapon across feather kills and the quest kit', async () => {
    const { armMeleeKills, wornKitPlan, toolPlan, plan, missingAfterGather } = await import('../src/quest/sweep-plan');
    for (const id of [1333, 1277]) {
        // The bare bank pass deposits the worn weapon. Only the rune scimitar is in the optional quest kit.
        const bank = [{ id, count: 1 }];
        const { need, wear } = wornKitPlan('desertrescue', new Map(), [], bank, []);
        expect(need.has(id)).toBe(id === 1333);
        const quest = plan(need, [], bank);
        const weapon = armMeleeKills([{ id: 314, count: 50, how: 'kill' }], bank, [], () => 99);
        expect(weapon).toBe(id);
        const tools = toolPlan([{ id, count: 1 }], need, [], [], bank, quest.withdraw, weapon);
        expect([...quest.withdraw, ...tools.withdraw]).toEqual(bank);
        expect(tools.missing).toEqual([]);
        const clothes = [1833, 1835, 1837].map(id => ({ id, count: 1 }));
        expect(missingAfterGather(need, clothes, bank, wear, weapon)).toEqual([]);
        if (id === 1333) {
            expect(missingAfterGather(need, clothes, [], wear, weapon)).toEqual(bank);
            expect(missingAfterGather(need, clothes, bank, [], weapon)).toEqual(bank);
            expect(missingAfterGather(need, clothes, bank, wear, 1277)).toEqual(bank);
        }
    }
});

test('the tool plan keeps the quest its own runes beside the casts',async()=>{
 const {toolPlan}=await import('../src/quest/sweep');
 const need=new Map([[556,3]]),tools=[{id:556,count:714}];
 // The quest plan takes its 3 air from a bank of 714: the casts get the other 711 and 3 are short for the shop plan.
 expect(toolPlan(tools,need,[],[],[{id:556,count:714}],[{id:556,count:3}])).toEqual({withdraw:[{id:556,count:711}],missing:[{id:556,count:3}]});
 // The quest's 3 air already in the pack are not the casts': all 714 come out of the bank.
 expect(toolPlan(tools,need,[{id:556,count:3}],[],[{id:556,count:714}],[])).toEqual({withdraw:[{id:556,count:714}],missing:[]});
 // A tool the quest does not need is planned as before, a worn bow counts as held.
 expect(toolPlan([{id:841,count:1},{id:882,count:40}],need,[],[{id:841,count:1}],[{id:882,count:21}],[])).toEqual({withdraw:[{id:882,count:21}],missing:[{id:882,count:19}]});
});

test('the way up to an upstairs target is the ground foot of the nearest ascending transport, followed down from a middle floor',async()=>{
 const {wayUp}=await import('../src/quest/sweep');
 const t=(from:{x:number;z:number;level:number},to:{x:number;z:number;level:number})=>({locName:'ladder',option:'op1',from,to,exact:false,src:'',toSrc:'',handler:''}) as any;
 // Hudo's counter on the Grand Tree's first floor: the ladder base at 2466,3495, not the wall beneath the counter; a way
 // down, one onto another floor and one 100 tiles off do not count. A second-floor target follows the middle ladder down.
 const transports=[t({x:2466,z:3495,level:0},{x:2466,z:3495,level:1}),t({x:2466,z:3495,level:1},{x:2466,z:3495,level:0}),
  t({x:2466,z:3495,level:1},{x:2466,z:3495,level:2}),t({x:2549,z:3508,level:0},{x:2549,z:3508,level:1})];
 expect(wayUp(transports,{x:2448,z:3509,level:1})).toEqual({x:2466,z:3495,level:0});
 expect(wayUp(transports,{x:2460,z:3500,level:2})).toEqual({x:2466,z:3495,level:0});
 expect(wayUp([],{x:2448,z:3509,level:1})).toEqual({x:2448,z:3509,level:0});
 expect(wayUp(transports,{x:3000,z:3000,level:0})).toEqual({x:3000,z:3000,level:0});
});

test('an underground target is approached by a surface tile near the dungeon, a surface target unchanged',async()=>{
 const {approachOf,UNDERGROUND}=await import('../src/quest/sweep');
 const t=(from:{x:number;z:number;level:number},to:{x:number;z:number;level:number})=>({locName:'trapdoor',option:'op1',from,to,exact:false,src:'',toSrc:'',handler:''}) as any;
 // Drezel under Paterdomus (quest-druidspirit start): the ground walk to 3440,9893 went into the level-56 Wilderness.
 const drezel={x:3440,z:9893,level:0},above={x:3440,z:3493,level:0};
 const near=(a:{x:number;z:number;level:number})=>a.z<UNDERGROUND&&a.level===0&&Math.max(Math.abs(a.x-above.x),Math.abs(a.z-above.z))<=80;
 for(const transports of [[],[t({x:3422,z:3485,level:0},{x:3440,z:9887,level:0})]])expect(near(approachOf(transports,drezel))).toBe(true);
 expect(approachOf([t({x:3422,z:3485,level:0},{x:3440,z:9887,level:0})],drezel)).toEqual({x:3422,z:3485,level:0});
 expect(approachOf([],{x:3222,z:3218,level:0})).toEqual({x:3222,z:3218,level:0});
});

test('a field on the tour of the other sellers and the quest start replaces a purchase; a field off it does not',async()=>{
 const {pickInstead,detour,tourOrder}=await import('../src/quest/sweep');
 const ard={x:2655,z:3283,level:0},mso={x:2595,z:3087,level:1},wydin={x:3014,z:3204,level:0},hudo={x:2448,z:3509,level:1},start={x:3047,z:3256,level:0};
 const lumbridge={x:3188,z:3266,level:0},yanille={x:2581,z:2968,level:0};
 const fields=(id:number,at:Tile)=>id===1957?[lumbridge,yanille].sort((a,b)=>Math.max(Math.abs(a.x-at.x),Math.abs(a.z-at.z))-Math.max(Math.abs(b.x-at.x),Math.abs(b.z-at.z))):[];
 const buy=(id:number,count:number,npc:string,tile:Tile)=>({id,count,name:npc,npcId:1,npc,tile});
 // TheFullMonty's Goblin Diplomacy from the Ardougne bank: an air rune in Yanille, redberries from Wydin, onions from
 // Hudo. The purchases run Yanille, Port Sarim (419 from Yanille against Hudo's 422), then 566 tiles back west: the
 // onion field adds far less to the tour, so the onions are picked and the shop list keeps the other two.
 const buys=[buy(1951,3,'Wydin',wydin),buy(1957,2,'Hudo',hudo),buy(556,1,'Magic store owner',mso)];
 expect(tourOrder(ard,buys.map(b=>b.tile))).toEqual([mso,wydin,hudo]);
 const r=pickInstead(buys,ard,start,fields);
 expect(r.buys.map(b=>b.npc)).toEqual(['Wydin','Magic store owner']);
 expect(r.picks.map(p=>({id:p.id,count:p.count}))).toEqual([{id:1957,count:2}]);
 expect(r.picks[0]!.detours.field).toBeLessThan(r.picks[0]!.detours.seller);
 expect(r.picks[0]!.detours.seller).toBe(detour([ard,mso,wydin,start],hudo));
 // Onions alone from the Ardougne bank for a quest starting in Ardougne: Hudo is the smaller detour and stays a purchase.
 const alone=pickInstead([buy(1957,2,'Hudo',hudo)],ard,{x:2662,z:3305,level:0},fields);
 expect(alone.buys.map(b=>b.npc)).toEqual(['Hudo']);
 expect(alone.picks).toEqual([]);
 // An item no field grows is never switched.
 expect(pickInstead([buy(1951,3,'Wydin',wydin)],ard,start,fields)).toEqual({buys:[buy(1951,3,'Wydin',wydin)],picks:[]});
 expect(detour([ard],hudo)).toBe(226);
 expect(detour([],hudo)).toBe(0);
});

test('a kit consumable bought nine in ten short still serves',async()=>{
 const {STACKS}=await import('../src/quest/sweep');
 // Arrows and runes stack; the bank pass marks their shop buys with atLeast = ceil(0.9 * count).
 expect(STACKS.has(556)).toBe(true);expect(STACKS.has(882)).toBe(true);expect(STACKS.has(1951)).toBe(false);
 expect(Math.ceil(18*0.9)).toBe(17);
});


test('elena dust need excludes only its single missing dust from the ground-floor shop plan',()=>{
 const missing=[{id:1975,count:1},{id:1927,count:1}];
 expect(heckelDustNeed('elena',missing)).toBe(true);
 expect(heckelDustNeed('rj',missing)).toBe(false);
 expect(heckelDustNeed('elena',[])).toBe(false);
 expect(heckelDustNeed('elena',plan(needs(presetFor('elena')),[{id:1975,count:1}],[]).missing)).toBe(false);
 expect(heckelDustNeed('elena',plan(new Map([[1975,1]]),[],[{id:1975,count:1}]).missing)).toBe(false);
 expect(groundShopNeeds('elena',missing)).toEqual([{id:1927,count:1}]);
 expect(groundShopNeeds('rj',missing)).toEqual(missing);
 const items=JSON.parse(readFileSync(new URL('../../../knowledge/items.json',import.meta.url),'utf8'));
 const item=(id:number)=>items.find((i:any)=>i.id===id),at={x:2615,z:3332,level:0};
 const planned=shopPlan(groundShopNeeds('elena',missing),at,item,nearestSeller);
 expect([...planned.buys,...planned.unsold].map(i=>i.id)).toEqual([1927]);
 expect(questGatherPlan('elena',missing,at,()=>Infinity).gathers.some(i=>i.id===1975)).toBe(false);
});

test('Heckel dust purchase observes travel, both floors, one item and coin debit',async()=>{
 let pos={x:2615,z:3332,level:0},held=0,coins=106,credit=true,travel=true,stock=0;
 const ops:number[]=[],waits:number[]=[];
 const io:HeckelIO={pos:()=>pos,held:()=>held,coins:()=>coins,
  gate:async()=>{pos={x:2461,z:3385,level:0};},
  travel:async to=>{if(travel)pos=to;return{ok:travel,detail:'fixture route'};},
  walk:async to=>{pos={...to};return{ok:true};},
  climb:async up=>{ops.push(up?1:3);pos={x:2466,z:3494,level:up?1:0};},
  open:async()=>true,row:()=>stock?{id:1975,count:stock}:undefined,
  buy:async row=>{expect(row.id).toBe(1975);if(credit){held++;coins-=2;}},close:async()=>{},
  wait:async(ok,ticks)=>{waits.push(ticks);return ok();},
  stock:async ticks=>{waits.push(ticks);if(ticks===110)stock=1;return stock>0;}};
 expect(await fetchHeckelDust(io)).toEqual({ok:true});
 expect(held).toBe(1);expect(coins).toBe(104);expect(pos.level).toBe(0);expect(ops).toEqual([1,3]);expect(waits).toContain(110);
 // A buy sent during the stock wait that took the unit: no second buy.
 held=0;let buys=0;pos={x:2615,z:3332,level:0};
 const won:HeckelIO={...io,buy:async()=>{buys++;},stock:async()=>{held++;coins-=2;return true;}};
 expect(await fetchHeckelDust(won)).toEqual({ok:true});
 expect(held).toBe(1);expect(buys).toBe(0);
 held=0;credit=false;
 expect(await fetchHeckelDust(io)).toMatchObject({ok:false,detail:expect.stringContaining('inventory credit unobserved')});
 travel=false;pos={x:2493,z:3488,level:0};
 expect(await fetchHeckelDust(io)).toMatchObject({ok:false,detail:expect.stringContaining('Stronghold ground leg to 2493,3488,0 failed')});
});


test('Heckel adapter uses the pinned Grand Tree ladder and its direct down option',async()=>{
 const actions:any[]=[];
 const s={direct:async(a:any)=>{actions.push(a);}} as unknown as Session;
 const io=heckelIO(s,{} as Parameters<typeof heckelIO>[1]);
 await io.climb(true);await io.climb(false);
 expect(actions).toEqual([
  {type:'interactLoc',x:2466,z:3495,locId:1747,optionIndex:1,reason:'SDK'},
  {type:'interactLoc',x:2466,z:3495,locId:1748,optionIndex:3,reason:'SDK'},
 ]);
 const map=readFileSync(new URL('../../../vendor/rs-sdk/server/content/maps/m38_54.jm2',import.meta.url),'utf8').split('==== LOC ====')[1]!;
 expect(map).toMatch(/^0 34 39: 1747 10\r?$/m);expect(map).toMatch(/^1 34 39: 1748 10\r?$/m);
});

test('Heckel travel accepts adjacent ground arrival while the southern gate approach stays exact',async()=>{
 const {fakeGame}=await import('../../core/test/fakegame');
 const ground={x:2493,z:3488,level:0},south={x:2461,z:3382,level:0};
 const g=fakeGame({x:2493,z:3478,level:0});
 g.state.nearbyNpcs=[];g.quirks.walkOffBy=-1;
 const world={blockedDoors:()=>[],route:(_from:Tile,to:Tile)=>({ok:true as const,cost:1,
  legs:[{kind:'walk' as const,to,tolerance:2}]})};
 try{
  const io=heckelIO(g as unknown as Session,world);
  expect(await io.travel(ground)).toEqual({ok:true});
  expect(g.state.player).toMatchObject({worldX:2492,worldZ:3488,level:0});
  expect(g.calls).toEqual([`walk ${ground.x},${ground.z}`]);
  Object.assign(g.state.player,{worldX:south.x-1,worldZ:south.z});
  g.quirks.walkOffBy=-1;
  expect(await io.travel(south)).toEqual({ok:true});
  expect(g.state.player).toMatchObject({worldX:south.x,worldZ:south.z,level:0});
  expect(g.calls.slice(1)).toEqual([`walk ${south.x},${south.z}`,`walk ${south.x},${south.z}`]);
 }finally{g.stop();}
},10000);

test('Heckel travel descends from the failed Bolkoy upstairs entry before the Stronghold south approach',async()=>{
 const {fakeGame}=await import('../../core/test/fakegame');
 const entry={x:2529,z:3162,level:1},down={x:2525,z:3162,level:0},south={x:2461,z:3382,level:0};
 const g=fakeGame({...entry,hp:69,maxHp:99,nearbyLocs:[{id:1746,x:2525,z:3162,level:1}]});
 g.state.nearbyNpcs=[];g.quirks.climbTo=down;g.quirks.climbDelayTicks=3;
 const planned:Tile[]=[],transport={locName:'laddertop',option:'op1',from:{...down,level:1},to:down,exact:false,src:'',toSrc:'',handler:''};
 const world={navigationGraph:()=>({transports:[transport],travel:[]}),blockedDoors:()=>[],route:(from:Tile,to:Tile)=>{
  planned.push({...to});
  if(from.level===1&&to.x===down.x&&to.z===down.z&&to.level===0)return{ok:true as const,cost:3,legs:[{kind:'transport' as const,loc:transport.locName,option:transport.option,at:transport.from,to:down,exact:false}]};
  return{ok:false as const,reason:'no_route' as const};
 }};
 try{
  const r=await heckelIO(g as unknown as Session,world).travel(south);
  expect(r).toEqual({ok:true});
  expect(planned).toEqual([south,down]);
  expect(g.calls).toContain('interact 2525,3162 op1');
  expect(g.state.player.level).toBe(0);
  expect(Math.max(Math.abs(g.state.player.worldX-south.x),Math.abs(g.state.player.worldZ-south.z))).toBeLessThanOrEqual(1);
 }finally{g.stop();}
},10000);

test('Elena saved proof requires bought dust, exact coins/assets, completion, XP and logout',()=>{
 const before:Parameters<typeof questSweepChecks>[1]={version:10,position:{x:2615,z:3332,level:0},vars:{165:0,101:0},
  inventories:{93:[2126,952,954,1927,231].map((id,slot)=>({id,slot,count:1})),95:[{id:995,slot:0,count:230}]},
  skills:Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:index===3?40:1}))};
 const after=structuredClone(before);after.vars[165]=29;after.vars[101]=1;after.skills[14]!.rawExperience=606250;
 after.inventories={93:[{id:995,slot:0,count:220},{id:952,slot:1,count:1},{id:1925,slot:2,count:4},{id:1505,slot:6,count:1}],94:[{id:1506,slot:0,count:1}],95:[]};
 const log='START 2615 3332 0\nQUEST_SWEEP_BUY {"item":1925,"npc":"Shop keeper","before":0,"after":3,"coinsBefore":230,"coins":224}\nQUEST_SWEEP_BUY {"item":1925,"npc":"Bolkoy","before":3,"after":4,"coinsBefore":224,"coins":222}\nQUEST_SWEEP_DOWN {"from":{"x":2529,"z":3162,"level":1},"to":{"x":2525,"z":3162,"level":0}}\nQUEST_SWEEP_HECKEL_APPROACH {"from":{"x":2529,"z":3162,"level":1},"to":{"x":2461,"z":3382,"level":0},"at":{"x":2461,"z":3382,"level":0},"observed":true}\nQUEST_SWEEP_HECKEL {"item":1975,"before":0,"after":1,"coinsBefore":222,"coins":220,"observed":true}\nQUEST_SWEEP_TREE_EXIT {"ok":true,"at":{"x":2466,"z":3491,"level":0}}\nQUEST_SWEEP_GATE {"ok":true}\nMILESTONE quest-sweep elena staged at {}\nQUEST_SWEEP_FLAG {"name":"Plague City","state":"complete"}\nRESULT ok qp=1\nLOGOUT logged-out\n';
 const verify=(text=log)=>questSweepChecks('elena-heckel-dust',before,after,text,{id:'elena-heckel-dust',exit:0,timedOut:false,saveMatched:true,seconds:1});
 expect(Object.values(verify()).every(Boolean)).toBe(true);
 after.inventories[93]![0]!.count--;expect(verify().assets).toBe(false);after.inventories[93]![0]!.count++;
 after.vars[165]=28;expect(verify()).toMatchObject({quest:false});after.vars[165]=29;
 after.skills[14]!.rawExperience--;expect(verify()).toMatchObject({reward:false});after.skills[14]!.rawExperience++;
 expect(verify(log.replace('LOGOUT logged-out','')).logout).toBe(false);
 expect(verify(log.replaceAll('"observed":true','"observed":false'))).toMatchObject({bought:false});
 expect(verify(log.replace('QUEST_SWEEP_TREE_EXIT','OMITTED_TREE_EXIT'))).toMatchObject({treeExit:false});
 expect(verify(log.replace('"z":3491','"z":3494'))).toMatchObject({treeExit:false});
 expect(verify(log.replace('QUEST_SWEEP_DOWN','OMITTED_DOWN'))).toMatchObject({descent:false});
 expect(verify(log.replace('QUEST_SWEEP_HECKEL_APPROACH','OMITTED_APPROACH'))).toMatchObject({approach:false});
 expect(verify(log.replaceAll('"x":2529','"x":2528'))).toMatchObject({approach:false,descent:false});
 expect(verify(log.replace('"x":2461,"z":3382,"level":0},"observed":true','"x":2464,"z":3382,"level":0},"observed":true'))).toMatchObject({approach:false});
 expect(verify(log.replace('"npc":"Bolkoy"','"npc":"Other keeper"'))).toMatchObject({budget:false});
 expect(verify(log.replace('"coins":222','"coins":221'))).toMatchObject({budget:false});
 expect(verify(log+log.split('\n').find(l=>l.startsWith('QUEST_SWEEP_HECKEL '))+'\n')).toMatchObject({bought:false});
});

test('Chompy leaves room to remake arrows after Elemental Workshop, even with bait and both hands full',async()=>{
 const {QUEST_PICKUPS,slotsFor,slotNeed,depositPlan}=await import('../src/quest/sweep-plan');
 const prior=[279,2402,284,2888,2886,2887,278];
 const kit=[946,557,1351,1942,1957,2128,329,563,995,1965,1982,329,1755,554,314,1573];
 const pack=[...kit,...prior].map(id=>({id,count:1}));
 const slots=slotNeed(slotsFor(QUEST_PICKUPS.chompybird!,pack),kit.length);
 const deps=depositPlan(pack,slots,()=>true,id=>prior.includes(id));
 const free=28-pack.filter(i=>!deps.some(d=>d.id===i.id)).length;
 expect(free).toBeGreaterThanOrEqual(11);
 expect(deps.every(d=>prior.includes(d.id))).toBe(true);
});

// The world router holds the outpost gate shut, so a run that stopped in the yard or on the agility course found no route.
test('a walk out of the Barbarian Outpost takes the pipe and the gate, and only when the router finds no route',async()=>{
 for(const [from,locs] of [[{x:2552,z:3561},[2116]],[{x:2540,z:3548},[2287,2116]]] as const){
  const player:{worldX:number;worldZ:number;level:number}={worldX:from.x,worldZ:from.z,level:0};
  let tick=0;
  const listeners=new Set<()=>void>(), clicked:number[]=[], asked:number[]=[];
  const to={x:2522,z:3594,level:0};
  const s:any={sdk:{getState:()=>({tick,player,inventory:[],equipment:[],skills:[],nearbyNpcs:[],nearbyLocs:[],gameMessages:[]}),getEquipment:()=>[],getInventory:()=>[]},
   client:{},bot:{},tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
   direct:async(a:any)=>{
    if(a.type==='walkTo'){player.worldX=a.x;player.worldZ=a.z;}
    if(a.type==='interactLoc'){
     clicked.push(a.locId);
     if(a.locId===2287&&player.worldZ<=3558)player.worldZ=3561;
     if(a.locId===2116&&player.worldX===2546)player.worldX=2545;
    }
    return {success:true};
   }};
  const router=async(tile:{x:number;z:number})=>{
   asked.push(player.worldX);
   if(player.worldX>=2546||player.worldZ<3560)return {ok:false,reason:'precondition',detail:'no route to 2522,3594,0'} as any;
   player.worldX=tile.x;player.worldZ=tile.z;return {ok:true} as any;
  };
  const stop=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
  try{expect(await walkFar(s,{} as any,to,150,{router})).toMatchObject({ok:true});}finally{stop();}
  expect(clicked).toEqual([...locs]);
  expect(asked[0]).toBe(from.x);
  expect(player).toMatchObject({worldX:2522,worldZ:3594});
 }
},30000);

test('a cold Karamja crossing keeps the mainland origin for offline planning',async()=>{
 for(const to of [{x:2793,z:3188,level:0},{x:2824,z:2959,level:0}]){
  const player={worldX:2613,worldZ:3094,level:0};
  const s:any={sdk:{getState:()=>({player,inventory:[],equipment:[],skills:[]}),getEquipment:()=>[],getInventory:()=>[]},tick:()=>0};
  const seen:unknown[]=[];
  const result=await walkFar(s,{} as any,to,150,{router:async tile=>{
   seen.push(tile);
   return {ok:false,reason:'timeout',detail:'route-service timeout (2000 ms)'};
  }});
  expect(seen).toEqual([to]);
  expect(result.ok).toBe(false);
 }
});

test('a dungeon departure never takes a surface corridor on a failed exit search',async()=>{
 const player={worldX:2936,worldZ:9851,level:0};
 const s:any={sdk:{getState:()=>({player,inventory:[],equipment:[],skills:[]}),getEquipment:()=>[],getInventory:()=>[]},tick:()=>0};
 const to={x:2612,z:3285,level:0}, seen:unknown[]=[];
 const result=await walkFar(s,{} as any,to,150,{router:async tile=>{
  seen.push(tile);
  return {ok:false,reason:'precondition',detail:'no route'};
 }});
 expect(seen).toEqual([to]);
 expect(result.ok).toBe(false);
});

test('a timed out Ardougne trip from the druids uses the Taverley ladder before the surface leg',async()=>{
 const player={worldX:2930,worldZ:9850,level:0};
 const ladder={id:1755,x:2884,z:9797,name:'Ladder'};
 const seen:number[]=[];
 const s:any={sdk:{getState:()=>({player,inventory:[],equipment:[],skills:[],nearbyLocs:[ladder]}),getEquipment:()=>[],getInventory:()=>[]},tick:()=>0,
  bot:{interactLoc:async(loc:any)=>{expect(loc.id).toBe(1755);player.worldX=2884;player.worldZ=3397;}}};
 const world={route:()=>({ok:true,cost:120,legs:[]})};
 const result=await walkFar(s,world as any,{x:2612,z:3285,level:0},150,{router:async tile=>{
  seen.push(tile.z);
  if(seen.length===1)return {ok:false,reason:'timeout',detail:'route-service timeout (2000 ms)'};
  if(player.worldZ>9000)expect(tile.z).toBeGreaterThan(9700);
  player.worldX=tile.x;player.worldZ=tile.z;
  return {ok:true};
 }});
 expect(result.ok).toBe(true);
 expect(seen).toContain(9797);
 expect(seen.at(-1)).toBe(3285);
});

test('a far walk whose quest guard has already aborted takes no leg and reports stopped',async()=>{
 const s:any={sdk:{getState:()=>({player:{worldX:2655,worldZ:3283,level:0},inventory:[]})},tick:()=>0};
 const r=await walkFar(s,{} as any,{x:3222,z:3218,level:0},150,{signal:AbortSignal.abort('quest guard')});
 expect(r).toEqual({ok:false,reason:'stopped',detail:'quest guard'});
});

test('the meal takes the preset food kinds first, then the best other edibles the bank holds for the units still short',()=>{
 const food=new Map([[379,4],[563,5]]);
 // No lobsters banked: four sharks stand in; the law runes are not edible and stay missing.
 expect(mealPlan(food,[],[{id:385,count:16},{id:1895,count:3}])).toEqual([{id:385,count:4}]);
 // One lobster banked and two sharks in the pack: the lobster, then one more edible unit.
 expect(mealPlan(food,[{id:385,count:2}],[{id:379,count:1},{id:333,count:5}])).toEqual([{id:379,count:1},{id:333,count:1}]);
 // Enough lobsters: nothing else.
 expect(mealPlan(food,[],[{id:379,count:9},{id:385,count:9}])).toEqual([{id:379,count:4}]);
 // Merlin's Crystal: the one bread banked is the beggar's (the quest plan withdraws it) and is no meal; a bread the pack
 // holds for the quest does not count as food carried either.
 const beggar=new Map([[2309,1]]);
 expect(mealPlan(food,[],[{id:2309,count:1}],[{id:2309,count:1}],beggar)).toEqual([]);
 expect(mealPlan(food,[{id:2309,count:1}],[{id:385,count:2}],[],beggar)).toEqual([{id:385,count:2}]);
});

test('a rune the quest needs and the preset also carries is planned once against the same bank stock',()=>{
 // Scorpion Catcher before the Barcrawl: the quest needs 3 law and 11 air runes, and the preset carries 5 law and 20 air.
 const need=new Map([[563,3],[556,11]]),food=new Map([[563,5],[556,20]]);
 const withdrawn=(bank:{id:number;count:number}[])=>{const quest=plan(need,[],bank).withdraw;return{quest,meal:mealPlan(food,[],bank,quest,need)};};
 // Three law runes banked: the quest takes all three and the meal asks for none, so no withdrawal meets an empty row.
 expect(withdrawn([{id:563,count:3},{id:556,count:40}])).toEqual({quest:[{id:563,count:3},{id:556,count:11}],meal:[{id:556,count:20}]});
 // Six banked: the quest's three, then the three that are left toward the preset's five.
 expect(withdrawn([{id:563,count:6},{id:556,count:25}]).meal).toEqual([{id:563,count:3},{id:556,count:14}]);
 // Enough banked: the preset's count on top of the quest's.
 expect(withdrawn([{id:563,count:50},{id:556,count:50}]).meal).toEqual([{id:563,count:5},{id:556,count:20}]);
 // Runes the pack holds count toward the quest first, then toward the preset.
 expect(mealPlan(food,[{id:563,count:4}],[{id:563,count:50}],[],need)).toEqual([{id:563,count:4}]);
});

test('Plague City\'s buckets of water are filled at the sink by the Ardougne bank, not fetched from the Catherby spawn',()=>{
 const ardougne={x:2655,z:3283,level:0};
 // One empty-bucket spawn by the bank cannot give four buckets: they come from the shop.
 const spawns=(id:number)=>id===1929?[{x:2823,z:3449,level:0}]:id===1925?[{x:2650,z:3290,level:0}]:[];
 const seller=(id:number)=>id===1925?300:id===1929?700:Infinity;
 const plan=gatherPlan([{id:1929,count:4}],ardougne,spawns,seller,()=>[],6,97,()=>[]);
 expect(plan.gathers).toEqual([{id:1929,count:4,how:'use'}]);
 expect(plan.still).toEqual([{id:1925,count:4}]);
});

import {fluffsExit,fluffsKittenGiven,inLumberYard,FLUFFS_FENCE} from '../src/quest/sweep';
test("Gertrude's Cat retries a closed unpaid Shilop talk only after the plan drains",async()=>{
 const {fluffsTalkSettled}=await import('../src/quest/sweep-plan');
 const settled=fluffsTalkSettled(105);
 expect(settled(100,true,false,false)).toBe(false);
 for(const tick of [101,102,103,104])expect(settled(tick,false,false,false)).toBe(false);
 expect(settled(105,false,false,false)).toBe(true);
 const resumed=fluffsTalkSettled(105);
 for(const tick of [105,105,105,106])expect(resumed(tick,false,false,false)).toBe(false);
 expect(resumed(107,true,false,false)).toBe(false);
 expect(resumed(108,false,false,false)).toBe(false);
 expect(resumed(109,false,false,false)).toBe(false);
 expect(resumed(110,false,false,false)).toBe(true);
 const charged=fluffsTalkSettled(105);
 for(const tick of [105,106,107,108])expect(charged(tick,false,false,true)).toBe(false);
 expect(charged(109,true,true,true)).toBe(false);
 expect(charged(110,false,true,true)).toBe(true);
 expect(fluffsTalkSettled(105)(101,false,true,true)).toBe(true);
});

test('Gertrude\'s Cat without Varrock Teleport climbs the yard fence, and a kitten-given journal resumes at the exit',()=>{
 const stuck={worldX:3296,worldZ:3497,level:0},upstairs={worldX:3306,worldZ:3511,level:1},outside={worldX:3305,worldZ:3492,level:0};
 expect(FLUFFS_FENCE).toEqual({id:2618,x:3305,z:3493});
 expect([stuck,upstairs].every(inLumberYard)).toBe(true);
 expect([outside,{worldX:3212,worldZ:3424,level:0},{worldX:3296,worldZ:3497,level:2}].some(inLumberYard)).toBe(false);
 // Magic 1 or no runes inside the yard: the fence. A castable teleport, or an account already out, keeps the teleport path.
 expect(fluffsExit(false,stuck)).toBe('fence');expect(fluffsExit(false,upstairs)).toBe('fence');
 expect(fluffsExit(true,stuck)).toBe('teleport');expect(fluffsExit(false,outside)).toBe('teleport');
 // %fluffs 5: started, inside the yard, no milk, sardine or kitten held.
 expect(fluffsKittenGiven('started',[{id:995}],stuck)).toBe(true);
 expect(fluffsKittenGiven('started',[],upstairs)).toBe(true);
 for(const id of [1927,1552,1554])expect(fluffsKittenGiven('started',[{id}],stuck)).toBe(false);
 for(const state of ['not started','complete','unknown',undefined])expect(fluffsKittenGiven(state,[],stuck)).toBe(false);
 expect(fluffsKittenGiven('started',[],outside)).toBe(false);
 // The quest script skips steps 1-4 on the resume and takes the fence before the teleport's walk; the sweep hands a
 // resumed run over before any bank pass.
 const fluffs=readFileSync(new URL('../../../scripts/generated/quest-fluffs.ts',import.meta.url),'utf8');
 const resume=fluffs.indexOf('fluffsJournalStage) : 0'),step1=fluffs.indexOf("q.talk('gertrude 1'"),fence=fluffs.indexOf("=== 'fence'"),teleport=fluffs.indexOf("q.teleport('varrock teleport'");
 expect(resume).toBeGreaterThan(0);expect(step1).toBeGreaterThan(resume);expect(fence).toBeGreaterThan(step1);expect(teleport).toBeGreaterThan(fence);
 expect(fluffs.slice(fence,teleport)).toMatch(/worldZ \?\? FENCE\.z\) < FENCE\.z/);
 const sweep=readFileSync(new URL('../src/quest/sweep.ts',import.meta.url),'utf8');
 expect(sweep.indexOf('QUEST_SWEEP_FLUFFS_RESUME')).toBeGreaterThan(0);
 expect(sweep.indexOf('QUEST_SWEEP_FLUFFS_RESUME')).toBeLessThan(sweep.indexOf('QUEST_SWEEP_BANK '));
});

import {BARE,bareDeposits,needs as questNeeds,presetFor as questPreset} from '../src/quest/sweep';
test('the Ice Queen run banks worn armour and needs its Fire Blast and Camelot runes; lobsters stay food', () => {
    expect(BARE.has('herogloves-owned')).toBe(true);
    const preset = questPreset('herogloves-owned');
    expect([...questNeeds(preset, false, 'herogloves-owned')].sort((a, b) => a[0] - b[0])).toEqual([[554, 150], [556, 125], [560, 30], [563, 1], [1265, 1], [2434, 1]]);
    expect([...questNeeds(preset, true, 'herogloves-owned')]).toEqual([[379, 6]]);
});
test('a quest that boards the Entrana ship banks every pack row it does not use', () => {
    expect(BARE.has('zanaris')).toBe(true);
    const preset = questPreset('zanaris'), need = questNeeds(preset, false, 'zanaris'), food = questNeeds(preset, true, 'zanaris');
    // The quest's own pack: bronze axe, knife and prayer potions are needed; the teleport runes and lobsters ride as food.
    expect([...need.keys()].sort((a, b) => a - b)).toEqual([946, 1351, 2434]);
    expect([...food.keys()].sort((a, b) => a - b)).toEqual([379, 556, 557, 563]);
    const tradeable = (id: number) => id === 771 || id === 772 ? false : true;
    // An army account's pack: scimitar, shortbow, arrows and a staff go; the quest pack, coins, a meal and the
    // untradeable dramen branch of a resumed run stay.
    const pack = [1331, 841, 882, 1387, 1351, 946, 2434, 563, 556, 379, 385, 995, 771].map(id => ({ id, count: 1 }));
    expect(bareDeposits('zanaris', pack, need, food, tradeable)).toEqual([1331, 841, 882, 1387]);
});

test('the runes of Waterfall come from a shop, not one by one from a spawn',()=>{
 const plan=questGatherPlan('waterfall',[{id:556,count:6},{id:555,count:6}],{x:3221,z:3219,level:0},()=>Infinity);
 expect(plan.gathers).toEqual([]);
 expect(plan.still).toEqual([{id:556,count:6},{id:555,count:6}]);
});
import {shopCoinTake,shortCoins} from '../src/quest/sweep';
test('a sweep with no shop to pay asks for the fares only',()=>{
 expect(shortCoins(120,60,0)).toBe(60);
 expect(shortCoins(120,60,1)).toBe(120);
 expect(shortCoins(60,60,0)).toBe(60);
});
test('the shop money of a pass comes on top of the coins the quest itself asks for',()=>{
 // Practice: Merlin's Crystal asks 500 coins; bread and a tinderbox cost 13. The pass took 500, paid 13 and failed its own check.
 expect(shopCoinTake(13,0,500,500)).toBe(13);
 // A quest that asks no coins: the coins carried and planned pay for the shops first.
 expect(shopCoinTake(25,0,0,0)).toBe(25);
 expect(shopCoinTake(25,40,0,0)).toBe(0);
 expect(shopCoinTake(25,10,0,0)).toBe(15);
 // Coins carried beyond the quest's own are shop money; coins short of it are not.
 expect(shopCoinTake(60,520,0,500)).toBe(40);
 expect(shopCoinTake(60,200,300,500)).toBe(60);
 expect(shopCoinTake(60,100,0,500)).toBe(60);
});

import {
    PRAYER_QUESTS,
    SEERS_ALTAR,
    prayerShort,
    BARE as BARE_QUESTS,
    RELLEKKA_EXIT_MIN_HP,
    RELLEKKA_TANKARD_EMPTY,
    RELLEKKA_TANKARD_FULL,
    RELLEKKA_TANKARD_SPAWN,
    inRellekkaTown,
    recoverLowHpInRellekka,
} from '../src/quest/sweep';
import { parseWaitOffline } from '../../core/src/wait-offline';
test('an account short of prayer points prays at the Seers altar before the Camelot quests, and Holy Grail goes bare',()=>{
 // Practice: with no points Merlin's Crystal ended `step protect from melee on` in Keep Le Faye.
 expect(Object.keys(PRAYER_QUESTS).sort()).toEqual(['ball','dragon','eadgar','feud','grail','hauntedmine','horror','ikov','magearena','merlin','troll','trolllove','viking']);
 expect(prayerShort(0,77,PRAYER_QUESTS.merlin!)).toBe(true);
 expect(prayerShort(PRAYER_QUESTS.merlin!-1,77,PRAYER_QUESTS.merlin!)).toBe(true);
 expect(prayerShort(PRAYER_QUESTS.merlin!,77,PRAYER_QUESTS.merlin!)).toBe(false);
 expect(prayerShort(0,63,PRAYER_QUESTS.viking!)).toBe(true);
 expect(prayerShort(63,63,PRAYER_QUESTS.viking!)).toBe(false);
 // The Titan's three prayers want more than Merlin's one; an account whose level is under the mark is full at its level.
 expect(PRAYER_QUESTS.grail!).toBeGreaterThan(PRAYER_QUESTS.merlin!);
 expect(prayerShort(45,45,PRAYER_QUESTS.grail!)).toBe(false);
 expect(prayerShort(44,45,PRAYER_QUESTS.grail!)).toBe(true);
 // The altar is prayed at from the tile east of it.
 expect([SEERS_ALTAR.id,SEERS_ALTAR.x,SEERS_ALTAR.z]).toEqual([409,2694,3462]);
 expect([SEERS_ALTAR.stand.x as number,SEERS_ALTAR.stand.z as number]).toEqual([SEERS_ALTAR.x+1,SEERS_ALTAR.z]);
 // The Entrana ship of Holy Grail takes nothing worn.
 expect(BARE_QUESTS.has('grail')).toBe(true);
 // The Tourist Trap's camp mercenaries jail a player with a weapon and armour worn; Witch's House needs points for its
 // Protect from Melee step.
 expect(BARE_QUESTS.has('desertrescue')).toBe(true);
 expect(prayerShort(0,43,PRAYER_QUESTS.ball!)).toBe(true);
 expect(prayerShort(41,43,PRAYER_QUESTS.ball!)).toBe(false);
});


import {BUILD_PACK,BUILD_MEALS,buildPack} from '../src/quest/sweep';
test('a Defence 1 build that fights with the bow takes the bow pack for Underground Pass and Regicide',()=>{
 const level=(skills:Record<string,number>)=>(skill:string)=>skills[skill]??1;
 // The halberd pure before its route: Attack 11, Ranged 99, Defence 1.
 const hally=level({Attack:11,Ranged:99,Defence:1});
 expect(buildPack('upass',hally)).toEqual([{id:861,count:1},{id:892,count:600},{id:2434,count:2}]);
 expect(buildPack('regicide',level({Attack:61,Ranged:99,Defence:1}))).toEqual([{id:861,count:1},{id:892,count:600}]);
 expect(BUILD_MEALS).toEqual({upass:12,regicide:8});
 // A quest with no bow pack, an account that wears rune armour, a melee account and one under the bow's level: none.
 expect(buildPack('cook',hally)).toEqual([]);
 expect(buildPack('upass',level({Attack:11,Ranged:99,Defence:40}))).toEqual([]);
 expect(buildPack('upass',level({Attack:99,Ranged:99,Defence:1}))).toEqual([]);
 expect(buildPack('upass',level({Attack:1,Ranged:49,Defence:1}))).toEqual([]);
 expect(Object.keys(BUILD_PACK).sort()).toEqual(['regicide','upass']);
});

import {prayerCovers,PRAYER_USED,PRAYER_MARGIN} from '../src/quest/sweep';
test('prayer potions ride as food when base Prayer covers the points the quest used in its bench', () => {
 expect(prayerCovers('tree',99)).toBe(true);
 expect(prayerCovers('tree',PRAYER_USED.tree!+PRAYER_MARGIN)).toBe(true);
 expect(prayerCovers('tree',PRAYER_USED.tree!+PRAYER_MARGIN-1)).toBe(false);
 expect(prayerCovers('tree',43)).toBe(false);
 expect(prayerCovers('grandtree',62)).toBe(true);
 expect(prayerCovers('zanaris',99)).toBe(false);
 // Monkey Madness used 384 points in its bench (21 sips at Prayer 43): even Prayer 99 keeps its potions.
 expect(prayerCovers('mm',99)).toBe(false);
});
test('a base Prayer level that covers a fight quest restores drained points at the altar instead of staging potions', async () => {
 const {prayerWanted,PRAYER_QUESTS}=await import('../src/quest/sweep-plan');
 // A covered level with drained points restores at the altar.
 expect(prayerWanted('tree',84)).toBe(PRAYER_USED.tree!+PRAYER_MARGIN);
 expect(prayerShort(0,84,prayerWanted('tree',84)!)).toBe(true);
 expect(prayerShort(84,84,prayerWanted('tree',84)!)).toBe(false);
 expect(prayerWanted('arena',72)).toBe(PRAYER_USED.arena!+PRAYER_MARGIN);
 expect(prayerShort(1,72,prayerWanted('arena',72)!)).toBe(true);
 // Below the cover the sweep stages the potions and makes no altar trip.
 expect(prayerWanted('tree',43)).toBeUndefined();
 expect(prayerWanted('zanaris',99)).toBeUndefined();
 // The cave monk takes 95% of the points, so Lost City wants only what its entry check asks for.
 expect(prayerWanted('zanaris',81,false,true)).toBe(43);
 expect(prayerShort(67,81,prayerWanted('zanaris',81,false,true)!)).toBe(false);
 expect(prayerWanted('tbwt',81,false,true)).toBe(43);
 expect(prayerWanted('grail',47,false,true)).toBe(27);
 expect(prayerWanted('grail',42,false,true)).toBe(PRAYER_QUESTS.grail);
 expect(prayerWanted('grail',47,false,false)).toBe(PRAYER_QUESTS.grail);
 // Shilo Village needs the points for its boss, so the altar comes before it.
 expect(prayerWanted('zombiequeen',81,false,true)).toBe(47);
 for (const quest of ['scorpion','elemental','chompybird']) {
  expect(prayerWanted(quest,81,false,true)).toBeGreaterThanOrEqual(8);
  expect(prayerShort(6,81,prayerWanted(quest,81,false,true)!)).toBe(true);
  expect(prayerShort(42,81,prayerWanted(quest,81,false,true)!)).toBe(false);
  expect(prayerWanted(quest,42,false,true)).toBeUndefined();
  expect(prayerWanted(quest,81,false,false)).toBeUndefined();
 }
 expect(prayerWanted('merlin',1)).toBe(PRAYER_QUESTS.merlin);
});
test('with the prayer guard each fight quest wants the most points that it used and a margin for a slow fight', async () => {
 const {prayerWanted,GUARDED_USED,GRANDTREE_DEMON_POINTS}=await import('../src/quest/sweep-plan');
 for (const [quest,used] of Object.entries(GUARDED_USED)) expect(prayerWanted(quest,81,false,true)!).toBeGreaterThanOrEqual(used+5);
 // Witch's House used 24 points, so 10 at the start were too few.
 expect(prayerWanted('ball',47,false,true)).toBe(30);
 // A quest with no potion row gets its altar stop too.
 expect(prayerWanted('regicide',81,false,true)).toBe(37);
 // The Grand Tree prays in a church on its way to the demon. A resume behind that church prays before it starts.
 expect(prayerWanted('grandtree',47,false,true)).toBe(9);
 expect(prayerWanted('grandtree',47,false,true,100)).toBe(GRANDTREE_DEMON_POINTS);
 expect(prayerWanted('grandtree',47,false,true,140)).toBe(9);
});
test('a preset antipoison is a food row, never a need: Monkey Madness carries its superantipoison only when held', async () => {
 const {ANTIPOISONS}=await import('../src/quest/sweep');
 const preset=presetFor('mm');
 expect((preset.inventory??[]).some(i=>i.id===2448)).toBe(true);
 expect(ANTIPOISONS).toContain(2448);
 expect(ANTIPOISONS).not.toContain(2446);
});
test('Monkey Madness finds its own monkey bones: the preset row rides as food, and the script holds the kill step', async () => {
 const {QUEST_FINDS}=await import('../src/quest/sweep');
 expect((presetFor('mm').inventory??[]).some(i=>i.id===3183)).toBe(true);
 expect(QUEST_FINDS.mm).toContain(3183);
 const src=require('node:fs').readFileSync(require('node:path').join(import.meta.dir,'../../../scripts/generated','quest-mm.ts'),'utf8');
 expect(src).toContain('if (!q.has(ITEM.bones)) await monkeyBones();');
});
test('Tree Gnome Village and The Grand Tree need the staff of fire worn', () => {
 for(const quest of ['tree','grandtree']){
  const {need,wear}=wornKitPlan(quest,new Map([[562,80]]),[],[],[]);
  expect(wear).toEqual([{id:1387,required:true}]);
  expect(need.get(1387)).toBe(1);
  expect(wornKitPlan(quest,new Map(),[],[],[{id:1387,count:1}]).need.has(1387)).toBe(false);
 }
});

test('a corridor end in another connected area is not the goal', async () => {
 const {sameArea}=await import('../src/quest/sweep');
 const t=(x:number,z:number,level=0)=>({x,z,level});
 expect(await sameArea(t(1,1),t(2,2,1))).toBe(false);
 const fake=async()=>Object.assign(()=>0,{areaOf:(p:{x:number})=>p.x<10?21:p.x<20?8579:-1}) as any;
 expect(await sameArea(t(15,0),t(12,0),fake)).toBe(true);
});

test('any meals in the pack meet the preset food rows; teleport runes need their own ids', async () => {
 const {foodShort}=await import('../src/quest/sweep');
 const food=new Map([[379,4],[563,2]]);
 const pack=(rows:[number,number][])=>rows.map(([id,count])=>({id,count}));
 expect(foodShort(food,pack([[385,8],[563,2]]))).toBe(false);
 expect(foodShort(food,pack([[385,3],[563,2]]))).toBe(true);
 expect(foodShort(food,pack([[385,8],[563,1]]))).toBe(true);
 expect(foodShort(food,pack([[2309,5],[563,2]]),new Map([[2309,2]]))).toBe(true);
});

test('rune swaps only for the fire-spell quests', async () => {
 const {FIRE_QUESTS}=await import('../src/quest/sweep');
 const {readdirSync,readFileSync}=await import('node:fs');
 // A fire quest's script picks melee or a cast by the pack's runes: quest-lib fireBlow, or fireCast itself (quest-mm.ts).
 const users=readdirSync(new URL('../../../scripts/generated',import.meta.url)).filter(f=>/^quest-.*\.ts$/.test(f)&&f!=='quest-lib.ts'&&/q\.fireBlow\(|\bfireCast\(/.test(readFileSync(new URL(`../../../scripts/generated/${f}`,import.meta.url),'utf8'))).map(f=>f.replace(/^quest-|\.ts$/g,'')).sort();
 expect([...FIRE_QUESTS].sort()).toEqual(users);
 expect(FIRE_QUESTS.has('magearena')).toBe(false);
});

test('a quest that starts with a tool or a staff in the hand wields the best weapon',async()=>{
 const {TOOL_HANDED_QUESTS,toolHandedKit}=await import('../src/quest/sweep-plan');
 for(const quest of TOOL_HANDED_QUESTS) expect(toolHandedKit(quest,1329).some(i=>i.id===1329&&i.required)).toBe(true);
 // A worn item in another slot stays in the kit.
 expect(toolHandedKit('chompybird',1329)).toEqual([{id:2866,required:false},{id:1329,required:true}]);
 // Entrana refuses a weapon, and Holy Grail and Demon Slayer bring their own.
 expect(['zanaris','grail','demon','priestperil'].filter(q=>TOOL_HANDED_QUESTS.has(q))).toEqual([]);
});
test('a melee fire quest packs no cast runes and wears the best melee weapon owned in place of the staff', async () => {
 const {fireQuestPack,fireQuestMelee,questWornKit,fireMeleeWeapon,wornKitPlan}=await import('../src/quest/sweep');
 const {armedStage,praysOnTheWay}=await import('../src/quest/sweep-plan');
 // The strict Ironman state at Tree Gnome Village: Attack 88, Strength 83 (Waterfall), Magic 44 (Imp Catcher).
 const strict=(k:string)=>({Attack:88,Strength:83,Magic:44} as Record<string,number>)[k]??1;
 const haggis=(k:string)=>({Attack:94,Magic:99} as Record<string,number>)[k]??1;
 const base=new Map([[562,80],[2434,2],[1511,6]]);
 expect(fireQuestMelee('tree',strict)).toBe(true);
 expect(fireQuestMelee('tree',haggis)).toBe(false);
 expect(fireQuestMelee('biohazard',strict)).toBe(false);
 expect([...fireQuestPack('tree',base,strict)]).toEqual([[2434,2],[1511,6]]);
 expect([...fireQuestPack('tree',new Map([[562,80]]),haggis)]).toEqual([[562,80]]);
 // The starter bronze sword beats the bronze dagger, a mithril scimitar beats both; a staff or a bow is no melee weapon.
 expect(fireMeleeWeapon([{id:1205,count:1},{id:1277,count:1},{id:1387,count:1},{id:841,count:1}],strict)).toBe(1277);
 expect(fireMeleeWeapon([{id:1277,count:1},{id:1329,count:1}],strict)).toBe(1329);
 // A rune scimitar needs Attack 40.
 expect(fireMeleeWeapon([{id:1277,count:1},{id:1333,count:1}],(k:string)=>k==='Attack'?30:1)).toBe(1277);
 expect(fireMeleeWeapon([{id:1387,count:1}],strict)).toBeUndefined();
 expect(questWornKit('tree',false)).toEqual([{id:1387,required:true}]);
 expect(questWornKit('tree',true,1277)).toEqual([{id:1277,required:true}]);
 expect(questWornKit('arena',true)).toEqual([]);
 expect(questWornKit('ikov',true,1277)).toEqual([{id:861,required:true}]);
 // Dragon Slayer wields the best weapon that the account owns, at any Magic level.
 expect(questWornKit('dragon',false,1329)).toEqual([{id:1329,required:true}]);
 expect(questWornKit('dragon',false)).toEqual([]);
 // Witch's House and The Tourist Trap wear their clothes and the best owned weapon, not one fixed scimitar.
 expect(questWornKit('ball',false,1357)).toEqual([{id:1059,required:true},{id:1357,required:true}]);
 expect(questWornKit('ball',false)).toEqual([{id:1059,required:true}]);
 expect(questWornKit('desertrescue',false,1329).map(i=>i.id)).toEqual([1833,1835,1837,1329]);
 // The Fremennik Trials wield it for the Draugen (stage 4). Thorvald's ladder refuses a weapon in the stages after it.
 expect(questWornKit('viking',false,1329)).toEqual([{id:1329,required:true}]);
 expect([armedStage('viking'),armedStage('viking',4),armedStage('viking',8),armedStage('dragon',9),armedStage('grail')]).toEqual([true,true,false,true,false]);
 // The Fremennik Trials pray in Seers' Village, before the first fight. A resume after that village prays first.
 expect([praysOnTheWay('viking'),praysOnTheWay('viking',2),praysOnTheWay('viking',4),praysOnTheWay('grail')]).toEqual([true,true,false,false]);
 // The banked sword is withdrawn to be worn; no staff of fire is asked for.
 const plan=wornKitPlan('tree',fireQuestPack('tree',base,strict),[],[{id:1277,count:1}],[],questWornKit('tree',true,1277));
 expect(plan.need.get(1277)).toBe(1);
 expect(plan.need.has(1387)).toBe(false);
});

test('Monkey Madness is melee at Strength 83 whatever the Magic level, with coins for the gnome food and no blood runes', async () => {
 const {fireQuestPack,fireQuestMelee,FIRE_MELEE_COINS}=await import('../src/quest/sweep');
 // The strict schedule reaches the row at Strength 83 and Magic 87 (Watch Tower first); the Haggis route at Strength 1, Magic 99.
 const strict=(k:string)=>({Attack:99,Strength:83,Magic:87,Prayer:47} as Record<string,number>)[k]??1;
 const haggis=(k:string)=>({Attack:99,Magic:99,Prayer:43} as Record<string,number>)[k]??1;
 expect(fireQuestMelee('mm',strict)).toBe(true);
 expect(fireQuestMelee('mm',haggis)).toBe(false);
 // Strength 83 alone does not make another fire quest melee at a higher Magic level.
 expect(fireQuestMelee('tree',strict)).toBe(false);
 const base=new Map([[565,200],[2357,1],[1759,1]]);
 expect([...fireQuestPack('mm',base,strict)]).toEqual([[2357,1],[1759,1],[995,FIRE_MELEE_COINS.mm!]]);
 expect(fireQuestPack('mm',base,haggis).get(565)).toBe(200);
});

test('a melee fire quest at Prayer 47 needs no prayer potion; a cast one keeps the spell budget', async () => {
 const {prayerCovers}=await import('../src/quest/sweep');
 const {questSweepNeeds}=await import('../src/quest/bank-needs');
 expect(prayerCovers('tree',47,true)).toBe(true);
 expect(prayerCovers('tree',47)).toBe(false);
 expect(prayerCovers('arena',26,true)).toBe(false);
 expect(prayerCovers('biohazard',99,true)).toBe(false);
 // The altar recharge asks the same melee budget, so a drained Prayer 47 account is recharged before the fights.
 const {prayerWanted,prayerShort,PRAYER_USED_MELEE,PRAYER_MARGIN}=await import('../src/quest/sweep');
 expect(prayerWanted('tree',47,true)).toBe(PRAYER_USED_MELEE.tree!+PRAYER_MARGIN);
 expect(prayerShort(3,47,prayerWanted('tree',47,true)!)).toBe(true);
 expect(prayerWanted('tree',47)).toBeUndefined();
 const strict=(k:string)=>({Attack:88,Strength:83,Magic:44,Prayer:47,Hitpoints:30} as Record<string,number>)[k]??1;
 const ids=[...questSweepNeeds('tree',strict).bank,...questSweepNeeds('tree',strict).shop].map(i=>i.id);
 for (const id of [2434,562,560,565,1387]) expect(ids).not.toContain(id);
});

test('an account that cannot cast The Grand Tree\'s Varrock Teleport takes the Karamja boat fare for the walk', async () => {
 const {teleportWalkFare,BOAT_FARES}=await import('../src/quest/sweep');
 expect(teleportWalkFare('grandtree',44,0)).toBe(BOAT_FARES);
 expect(teleportWalkFare('grandtree',24,5)).toBe(BOAT_FARES);
 expect(teleportWalkFare('grandtree',44,1)).toBe(0);
 expect(teleportWalkFare('grail',66,3)).toBe(BOAT_FARES*2);
 expect(teleportWalkFare('grail',44,10)).toBe(BOAT_FARES*2);
 expect(teleportWalkFare('grail',66,8)).toBe(0);
 expect(teleportWalkFare('tree',44,0)).toBe(0);
});
// Bigchopper.log:8873-8878: bound for the Magic Store owner (2595,3087,1), the far walk stopped at 2590,3094 outside the
// shut guild doors; the client rejected 2590,3089 and the world router found no route.
import {magicGuildApproach,enterMagicGuild,inMagicGuild,MAGIC_GUILD} from '../src/quest/sweep';
test('a Magic Guild seller is entered by the nearest door at Magic 66 and refused below it',async()=>{
 const owner={x:2595,z:3087,level:1},outside={x:2590,z:3094,level:0};
 expect(inMagicGuild(owner)&&inMagicGuild({x:2590,z:3089,level:0})&&!inMagicGuild(outside)).toBe(true);
 expect(magicGuildApproach(owner,outside,50)).toEqual({refused:'Magic Guild entry needs Magic 66, have 50'});
 expect(magicGuildApproach(owner,{x:2600,z:3090,level:0},66)).toEqual({door:MAGIC_GUILD.doors[1]});
 expect(magicGuildApproach(owner,{x:2590,z:3089,level:0},50)).toEqual({});
 expect(magicGuildApproach({x:3012,z:3259,level:0},outside,1)).toEqual({});
 let player={worldX:outside.x,worldZ:outside.z,level:0},tick=0,through=true;
 const listeners=new Set<()=>void>(),walks:Tile[]=[],opened:number[]=[];
 // m40_48.jm2: 1601 and 1600 at 2584,3087-3088 (west), 1600 and 1601 at 2597,3087-3088 (east).
 const state={player,nearbyLocs:[{id:1601,name:'Door',x:2584,z:3087},{id:1600,name:'Door',x:2584,z:3088},{id:1600,name:'Door',x:2597,z:3087},{id:1601,name:'Door',x:2597,z:3088}]};
 const s={sdk:{getState:()=>state},tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  bot:{openDoor:async(loc:{id:number;x:number})=>{opened.push(loc.id);if(through){player.worldX=loc.x===2584?2585:2596;player.worldZ=3087;}return{success:true};}}} as unknown as Session;
 const walk=async(_s:Session,_w:unknown,to:Tile)=>{walks.push(to);player.worldX=to.x;player.worldZ=to.z;return{ok:true};};
 const timer=startTickPump(()=>{tick++;for(const cb of listeners)cb();});
 try{
  // The observed ground-floor approach: the walk to the door's outer tile, the door, then the bot inside.
  const door=magicGuildApproach(owner,outside,70).door!;
  expect(await enterMagicGuild(s,{} as never,door,walk)).toEqual({ok:true});
  expect([walks,opened.length,inMagicGuild({x:player.worldX,z:player.worldZ,level:0})]).toEqual([[door],1,true]);
  // A door that leaves the bot outside is a refused transition, not a walk to the stairs.
  through=false;player.worldX=outside.x;player.worldZ=outside.z;
  expect(await enterMagicGuild(s,{} as never,MAGIC_GUILD.doors[1]!,walk)).toEqual({ok:false,reason:'transition',detail:'Magic Guild door at 2597,3087 left the bot at 2597,3087,0'});
  state.nearbyLocs=[];
  expect(await enterMagicGuild(s,{} as never,MAGIC_GUILD.doors[1]!,walk)).toEqual({ok:false,reason:'transition',detail:'Magic Guild door unobserved at 2597,3087'});
  // A walk that crosses the west door and stops inside the guild needs no door.
  through=true;opened.length=0;
  const crossed=async(_s:Session,_w:unknown,to:Tile)=>{walks.push(to);player.worldX=2586;player.worldZ=3088;return{ok:true};};
  expect(await enterMagicGuild(s,{} as never,MAGIC_GUILD.doors[0]!,crossed)).toEqual({ok:true});
  expect(opened).toEqual([]);
  // An opened door is absent from the state for 3 ticks; the bot on the door tile waits for the shut door.
  player.worldX=outside.x;player.worldZ=outside.z;
  const shutAt=tick+3;
  const closed=[{id:1601,name:'Door',x:2584,z:3087},{id:1600,name:'Door',x:2584,z:3088}];
  Object.defineProperty(state,'nearbyLocs',{get:()=>tick>=shutAt?closed:[],configurable:true});
  expect(await enterMagicGuild(s,{} as never,MAGIC_GUILD.doors[0]!,walk)).toEqual({ok:true});
  expect(opened).toEqual([1601]);
  // Forward reserve to walk when supplied, and omit opts when not supplied.
  const calls: ({ reserve?: ReadonlyMap<number, number> } | undefined)[] = [];
  const recWalk = async (_s: Session, _w: unknown, to: Tile, _lim?: number, opts?: { reserve?: ReadonlyMap<number, number> }) => {
   calls.push(opts);
   player.worldX = to.x;
   player.worldZ = to.z;
   return { ok: true };
  };
  const reserve = new Map([[557, 100]]);
  Object.defineProperty(state, 'nearbyLocs', { value: closed, configurable: true });
  player.worldX = outside.x;
  player.worldZ = outside.z;
  expect(await enterMagicGuild(s, {} as never, MAGIC_GUILD.doors[0]!, recWalk, reserve)).toEqual({ ok: true });
  player.worldX = outside.x;
  player.worldZ = outside.z;
  expect(await enterMagicGuild(s, {} as never, MAGIC_GUILD.doors[0]!, recWalk)).toEqual({ ok: true });
  expect(calls).toEqual([{ reserve }, undefined]);
 }finally{timer();}
},30000);

test('planTeleportRunes uses off-thread planning when available and skips routing without law runes', async () => {
 const {planTeleportRunes}=await import('../src/quest/sweep');
 const names=new Map([[563,'lawrune'],[554,'firerune'],[556,'airrune']]);
 const ids=new Map([...names.entries()].map(([id,n])=>[n,id]));
 const from={x:3200,z:3200,level:0},to={x:2960,z:3380,level:0};
 const acct={items:[],counts:{},coins:0,skills:{},quests:{}} as any;
 let syncCalls=0,offCalls=0;
 const syncWorld={offThread:false,route:()=>{syncCalls++;return{ok:true,cost:10,legs:[{kind:'travel',travel:{kind:'spell',runes:[{item:'lawrune',count:1},{item:'airrune',count:3}]}}]};}} as any;
 const offWorld={offThread:true,route:()=>{syncCalls++;return{ok:false};}} as any;

 // No law runes in pack or bank exits before invoking any router.
 expect(await planTeleportRunes(offWorld,from,to,acct,[{id:556,count:10}],id=>names.get(id),n=>ids.get(n),5000,async()=>{offCalls++;return null;})).toEqual([]);
 expect([syncCalls,offCalls]).toEqual([0,0]);

 // World with offThread=true plans off-thread rather than calling world.route synchronously.
 const teleOff=await planTeleportRunes(offWorld,from,to,acct,[{id:563,count:2},{id:556,count:6}],id=>names.get(id),n=>ids.get(n),5000,async(_f,_t,a)=>{
  offCalls++;
  expect(a.counts?.lawrune).toBe(2);
  return {cost:5,legs:[{kind:'travel',travel:{kind:'spell',name:'lumbridge',cost:5,from,to,coins:0,quests:[],skills:{},runes:[{item:'lawrune',count:1},{item:'airrune',count:3}]}}]} as any;
 });
 expect(teleOff).toEqual([{id:563,count:1},{id:556,count:3}]);
 expect([syncCalls,offCalls]).toEqual([0,1]);

 // World without offThread falls back cleanly to synchronous world.route.
 const teleSync=await planTeleportRunes(syncWorld,from,to,acct,[{id:563,count:1},{id:556,count:3}],id=>names.get(id),n=>ids.get(n));
 expect(teleSync).toEqual([{id:563,count:1},{id:556,count:3}]);
 expect(syncCalls).toBe(1);
});

test('a route worker fault while the sweep plans teleport runes is no plan, not a failed walk', async () => {
 const {planTeleportRunes}=await import('../src/quest/sweep');
 const names=new Map([[563,'lawrune'],[556,'airrune']]),ids=new Map([...names.entries()].map(([id,n])=>[n,id]));
 const from={x:3200,z:3200,level:0},to={x:2960,z:3380,level:0},acct={items:[],counts:{},coins:0,skills:{},quests:{}} as any;
 const offWorld={offThread:true,route:()=>{throw Error('the game thread must not search');}} as any;
 const fault=async()=>{throw Error('route worker failed: out of memory');};
 expect(await planTeleportRunes(offWorld,from,to,acct,[{id:563,count:2},{id:556,count:6}],id=>names.get(id),n=>ids.get(n),5000,fault)).toEqual([]);
});

test('planTeleportRunes with priceDetour=true skips bank detours beaten by direct travel and extracts runes from plan.bank.then', async () => {
 const {planTeleportRunes}=await import('../src/quest/sweep');
 const names=new Map([[563,'lawrune'],[556,'airrune'],[557,'earthrune'],[995,'coins']]);
 const ids=new Map([...names.entries()].map(([id,n])=>[n,id]));
 const from={x:2808,z:3086,level:0},to={x:2881,z:2948,level:0};
 const acct={items:[],counts:{},coins:0,skills:{Magic:60},quests:{}} as any;
 const bank=[{id:563,count:20},{id:556,count:60},{id:557,count:20},{id:995,count:5000}];
 const offWorld={offThread:true,route:()=>{throw Error('the game thread must not search');}} as any;
 const seen: { acctLaws: number; stock: unknown }[] = [];

 // Direct walk beats bank detour (plan.bank undefined, e.g. Tai Bwo Wannai -> Shilo Village): returns [].
 const noDetour=await planTeleportRunes(offWorld,from,to,acct,bank,id=>names.get(id),n=>ids.get(n),5000,async(_f,_t,a,stock)=>{
  seen.push({acctLaws:a.counts?.lawrune??0,stock});
  return {cost:95,legs:[{kind:'walk',from,to,cost:95}]} as any;
 },true);
 expect(noDetour).toEqual([]);
 expect(seen[0]).toEqual({acctLaws:0,stock:{coins:0,items:{lawrune:20,airrune:60,earthrune:20}}});

 // Bank detour beats direct travel (plan.bank chosen): extracts spell runes from plan.bank.then (not plan.legs).
 const withDetour=await planTeleportRunes(offWorld,from,to,acct,bank,id=>names.get(id),n=>ids.get(n),5000,async()=>{
  return {
   cost:60,
   legs:[{kind:'walk',from,to:{x:3092,z:3243,level:0},cost:5}],
   bank:{
    at:{x:3092,z:3243,level:0},coins:0,items:{lawrune:1,airrune:3,earthrune:1},
    then:[{kind:'travel',travel:{kind:'spell',name:'lumbridge',runes:[{item:'lawrune',count:1},{item:'airrune',count:3},{item:'earthrune',count:1}]}}],
   },
  } as any;
 },true);
 expect(withDetour).toEqual([{id:563,count:1},{id:556,count:3},{id:557,count:1}]);

 // Route worker fault under priceDetour=true returns [] cleanly.
 const fault=async()=>{throw Error('route worker busy');};
 expect(await planTeleportRunes(offWorld,from,to,acct,bank,id=>names.get(id),n=>ids.get(n),5000,fault,true)).toEqual([]);
});

test('planStageTeleportRunes stages leg-1 teleport to distant first shop and deducts leg-1 runes before leg-2', async () => {
 const {planStageTeleportRunes}=await import('../src/quest/sweep-travel');
 const names=new Map([[563,'lawrune'],[556,'airrune'],[554,'firerune']]);
 const ids=new Map([...names.entries()].map(([id,n])=>[n,id]));
 const edgeville={x:3094,z:3491,level:0};
 const grandTree={x:2466,z:3494,level:0};
 const ardyZoo={x:2612,z:3285,level:0};
 const acct={items:[],counts:{},coins:0,skills:{Magic:66},quests:{}} as any;
 const bank=[{id:563,count:2},{id:556,count:10},{id:554,count:4}];
 const offWorld={offThread:true,route:()=>{throw Error('the game thread must not search');}} as any;
 const calls: { from: typeof edgeville; to: typeof edgeville; laws: number }[] = [];
 const mockPlan = async (f: typeof edgeville, t: typeof edgeville, a: any) => {
  calls.push({ from: f, to: t, laws: a.counts?.lawrune ?? 0 });
  if (f.x === edgeville.x && t.x === grandTree.x) {
   return { cost: 40, legs: [{ kind: 'travel', travel: { kind: 'spell', name: 'camelot', runes: [{ item: 'lawrune', count: 1 }, { item: 'airrune', count: 5 }] } }] } as any;
  }
  if (f.x === grandTree.x && t.x === ardyZoo.x) {
   return { cost: 90, legs: [{ kind: 'walk', from: f, to: t, cost: 90 }] } as any;
  }
  return { cost: 50, legs: [{ kind: 'travel', travel: { kind: 'spell', name: 'trollheim', runes: [{ item: 'lawrune', count: 2 }, { item: 'firerune', count: 2 }] } }] } as any;
 };

 // Eadgar: Edgeville -> Grand Tree stages 1 Camelot tele; leg 2 sees bank reduced by 1 law and needs 0 extra tele runes.
 const eadgarRunes = await planStageTeleportRunes(offWorld, edgeville, grandTree, ardyZoo, acct, bank, id => names.get(id), n => ids.get(n), 5000, mockPlan);
 expect(eadgarRunes).toEqual([{ id: 563, count: 1 }, { id: 556, count: 5 }]);
 expect(calls.map(c => ({ fromX: c.from.x, toX: c.to.x, laws: c.laws }))).toEqual([
  { fromX: 3094, toX: 2466, laws: 2 },
  { fromX: 2466, toX: 2612, laws: 1 },
 ]);

 // Nearby first shop (<= 120 tiles) skips two-leg split and plans directly from -> dest.
 calls.length = 0;
 const nearShop = { x: 3050, z: 3490, level: 0 };
 const directRunes = await planStageTeleportRunes(offWorld, edgeville, nearShop, { x: 2827, z: 10066, level: 1 }, acct, bank, id => names.get(id), n => ids.get(n), 5000, mockPlan);
 expect(directRunes).toEqual([{ id: 563, count: 2 }, { id: 554, count: 2 }]);
 expect(calls).toHaveLength(1);
});
// Bench extra:sweep-routequest-planks-outpost: the plan from the Barbarian Outpost to Mort'ton found no route, so the
// sweep staged no Varrock Teleport and came back by the boats (1,116 ticks to the quest start).
test('a rune plan for a Morytania start aims at the trapdoor west of Paterdomus', async () => {
 const {teleportPlanTile}=await import('../src/quest/sweep-travel');
 const west={x:3405,z:3506,level:0};
 expect(teleportPlanTile({x:3502,z:3476,level:0})).toEqual(west);
 expect(teleportPlanTile({x:3489,z:3294,level:0})).toEqual(west);
 expect(teleportPlanTile({x:3254,z:3420,level:0})).toEqual({x:3254,z:3420,level:0});
});
test('the far walk takes a route worker fault as no plan and walks the ground; an aborted run still rejects', async () => {
 const {sweepPlan}=await import('../src/quest/sweep');
 const {executionContext}=await import('../../../vendor/rs-sdk/sdk/execution-context');
 const from={x:3200,z:3200,level:0},to={x:2960,z:3380,level:0},acct={items:[],counts:{lawrune:1},coins:0,skills:{},quests:{}} as any;
 const offWorld={offThread:true,route:()=>{throw Error('the game thread must not search');}} as any;
 const legs=[{kind:'travel',travel:{kind:'spell',name:'falador',runes:[]}}] as any;
 expect(await sweepPlan(offWorld,from,to,acct,5000,async()=>({cost:5,legs}))).toEqual({cost:5,legs});
 expect(await sweepPlan(offWorld,from,to,acct,5000,async()=>null)).toBeNull();
 expect(await sweepPlan(offWorld,from,to,acct,5000,async()=>{throw Error('route worker failed: out of memory');})).toBeNull();
 const controller=new AbortController();controller.abort(Error('session stopped'));
 await expect(executionContext.run({signal:controller.signal} as any,()=>sweepPlan(offWorld,from,to,acct,5000,async()=>{throw controller.signal.reason;}))).rejects.toThrow('session stopped');
 // A world that searches on the game thread: not-ok is no plan.
 expect(await sweepPlan({offThread:false,route:()=>({ok:false,reason:'budget'})} as any,from,to,acct)).toBeNull();
 expect(await sweepPlan({offThread:false,route:()=>({ok:true,cost:7,legs})} as any,from,to,acct)).toEqual({cost:7,legs});
});

test('Ikov runs bare with excess food trimmed, and newly mapped quests enforce WORN_KIT and QUEST_FINDS', async () => {
 const {ikovExcessMeals}=await import('../src/quest/sweep');
 expect(BARE.has('ikov')).toBe(true);
 const ikovFood=questNeeds(questPreset('ikov'),true,'ikov');
 expect(ikovExcessMeals([{id:385,count:12},{id:225,count:20}],ikovFood)).toEqual([{id:385,deposit:10}]);
 expect(ikovExcessMeals([{id:385,count:2}],ikovFood)).toEqual([]);
 expect(wornKitPlan('ikov',questNeeds(questPreset('ikov'),false,'ikov'),[],[],[]).wear).toEqual([{id:861,required:true}]);
 expect(wornKitPlan('desertrescue',questNeeds(questPreset('desertrescue'),false,'desertrescue'),[],[],[]).need.has(1833)).toBe(true);
 expect(wornKitPlan('desertrescue',questNeeds(questPreset('desertrescue'),false,'desertrescue'),[],[],[]).need.has(1835)).toBe(true);
 expect(wornKitPlan('desertrescue',questNeeds(questPreset('desertrescue'),false,'desertrescue'),[],[],[]).need.has(1837)).toBe(true);
 expect(wornKitPlan('druidspirit',questNeeds(questPreset('druidspirit'),false,'druidspirit'),[],[],[]).need.has(552)).toBe(true);
 expect(wornKitPlan('trolllove',questNeeds(questPreset('trolllove'),false,'trolllove'),[],[],[]).need.has(3105)).toBe(true);
 expect(wornKitPlan('hauntedmine',questNeeds(questPreset('hauntedmine'),false,'hauntedmine'),[],[],[]).need.has(1387)).toBe(true);
 const {QUEST_FINDS}=await import('../src/quest/sweep');
 expect(QUEST_FINDS.druidspirit).toEqual([2952]);
});

import {fightMeals,keepsFightMeal,withFightMeals,fightMealsShort,prayerPotionDemand,QUEST_CASTS as CASTS,crossesWilderness} from '../src/quest/sweep';
test('Treus keeps counted sharks while the bank frees space for the lift key and fungus', async () => {
 const {depositPlan,mealPlan,slotNeed,slotsFor,staysCount,sturdyFoodTrim} = await import('../src/quest/sweep-plan');
 const fight=fightMeals('hauntedmine',99);
 const pack=[...Array.from({length:6},()=>({id:385,count:1})),{id:995,count:2001},{id:556,count:200},{id:2958,count:4}];
 const stock=[{id:385,count:14},{id:329,count:20}];
 const needs=new Map([[556,260],[1755,1],[1387,1],[560,65]]);
 const food=withFightMeals(new Map([[385,21]]),'hauntedmine',99);
 const take=[{id:1755,count:1},{id:556,count:60},{id:560,count:65},{id:1387,count:1},...mealPlan(food,pack,stock)];
 const keep=(id:number)=>needs.has(id)||keepsFightMeal(fight,id);
 const slots=slotNeed(slotsFor(take,pack),staysCount(pack,keep),'hauntedmine');
 expect(BARE.has('hauntedmine')).toBe(true);
 expect(keepsFightMeal(fight,385)).toBe(true);
 expect(sturdyFoodTrim(take,needs,fight,99,99)).toEqual([]);
 expect(depositPlan(pack,slots,keep).some(i=>i.id===385)).toBe(false);
 expect(fightMealsShort(21,pack,take)).toBe(0);
 expect(28-pack.length-slotsFor(take,pack)+1).toBeGreaterThanOrEqual(2); // staff equipped
});

test('a quest fight stages meals for the live account hitpoints, not the all-99 preset', () => {
 // Stirmypot: 31 hitpoints; the preset carried 2 lobsters and the sweep withdrew none.
 expect(fightMeals('biohazard',31)).toBe(6);
 expect(fightMeals('priestperil',18)).toBe(5);
 expect(fightMeals('imp',10)).toBe(0);
 expect(fightMeals('dragon',99)).toBe(7);
 expect(keepsFightMeal(7,1891)).toBe(true);
 expect(keepsFightMeal(0,1891)).toBe(false);
 expect(keepsFightMeal(7,1907)).toBe(false);
 const food=withFightMeals(new Map([[379,2],[563,4],[555,4]]),'biohazard',31);
 expect(food.get(379)).toBe(6);
 expect(food.get(563)).toBe(4);
 // Priest in Peril's preset has no meal: lobsters stand in.
 expect(withFightMeals(new Map([[563,2]]),'priestperil',18).get(379)).toBe(5);
 expect(withFightMeals(new Map([[379,2]]),'imp',10).get(379)).toBe(2);
 expect(fightMealsShort(6,[{id:379,count:2}],[{id:385,count:3}])).toBe(1);
 expect(fightMealsShort(6,[{id:379,count:2}],[{id:379,count:4}])).toBe(0);
 expect(fightMealsShort(0,[],[])).toBe(0);
});
test('Biohazard brings strike casts for a Magic account', () => {
 expect(CASTS['biohazard']).toBe(12);
});
test('prayer potion demand is the preset count unless Prayer covers the fights', () => {
 expect(prayerPotionDemand('tree',1)).toBeGreaterThan(0);
 expect(prayerPotionDemand('tree',99)).toBe(0);
 expect(prayerPotionDemand('imp',1)).toBe(0);
});
test('a surface walk whose straight line enters the Wilderness goes to the router', () => {
 // Lumbridge to Drezel's 3440,9893 walked as a surface tile went through Wilderness level 56.
 expect(crossesWilderness({x:3222,z:3218},{x:3249,z:3965})).toBe(true);
 expect(crossesWilderness({x:3222,z:3218},{x:3210,z:3424})).toBe(false);
 expect(crossesWilderness({x:3100,z:3500},{x:3100,z:3519})).toBe(false);
});

import {withExitRunes,needs as sweepNeeds,presetFor as sweepPreset} from '../src/quest/sweep';
import { packSpellNear, startBehindDoor } from '../src/quest/sweep-travel';
test('Biohazard requires the runes of one Ardougne Teleport from the bank for an account that can cast it', () => {
 const food=sweepNeeds(sweepPreset('biohazard'),true,'biohazard');
 expect(food.get(563)).toBe(4);
 const base=sweepNeeds(sweepPreset('biohazard'),false,'biohazard');
 expect(base.has(563)).toBe(false);
 // Magic 51 casts the exit: 2 law and 2 water move to the required plan; the second teleport's runes stay optional.
 const cast=withExitRunes(base,food,'biohazard',51);
 expect(cast.base.get(563)).toBe(2);
 expect(cast.base.get(555)).toBe(2);
 expect(cast.food.get(563)).toBe(2);
 expect(cast.food.get(555)).toBe(2);
 // Magic 50 cannot cast it: the plan stays as it was, and the bot leaves by Kilron's ladder.
 const low=withExitRunes(base,food,'biohazard',50);
 expect(low.base.has(563)).toBe(false);
 expect(low.food.get(563)).toBe(4);
 // A resume past the exit spent the runes: none is added back.
 const spent=new Map(food);spent.delete(563);spent.delete(555);
 expect(withExitRunes(base,spent,'biohazard',99).base.has(563)).toBe(false);
 expect(withExitRunes(base,food,'imp',99).base.size).toBe(base.size);
});

test('D-001 walkFar routes directly from Watchtower top (2934, 4714, 2) to Yanille (2599, 3088, 0) via sweepPlan without QUEST_SWEEP_DOWN', async () => {
 const logs: string[] = [];
 const origLog = console.log;
 const routedTargets: Array<{ x: number; z: number; level: number }> = [];
 const session: any = {
  sdk: { getState: () => ({ player: { worldX: 2934, worldZ: 4714, level: 2 }, inventory: [], equipment: [], skills: [] }) },
  tick: () => 0,
 };
 const world: any = {
  navigationGraph: () => ({ transports: [] }),
  route: (from: { x: number; z: number; level: number }, to: { x: number; z: number; level: number }) => {
   if (from.x === 2934 && from.z === 4714 && from.level === 2 && to.x === 2599 && to.z === 3088 && to.level === 0) {
    return {
     ok: true,
     cost: 25,
     legs: [{ kind: 'travel', travel: { id: 'watchladderdown', kind: 'loc', from: { x: 2933, z: 4711, level: 2 }, to: { x: 2549, z: 3112, level: 1 } } }],
    };
   }
   return { ok: false, reason: 'no_route' };
  },
 };
 console.log = (msg?: unknown) => { logs.push(String(msg ?? '')); };
 try {
  const res = await (walkFar as any)(session, world, { x: 2599, z: 3088, level: 0 }, 150, {
   router: async (t: { x: number; z: number; level: number }) => {
    routedTargets.push(t);
    return { ok: true };
   },
  });
  expect(res).toEqual({ ok: true });
 } finally {
  console.log = origLog;
 }
 expect(routedTargets).toEqual([{ x: 2599, z: 3088, level: 0 }]);
 expect(routedTargets).not.toContainEqual({ x: 2934, z: 4714, level: 0 });
 expect(logs.some(l => l.startsWith('QUEST_SWEEP_DOWN '))).toBe(false);
});

test('walkFar hands a goal the sweep plan proved has no route to goTo and walks no ground hop toward it', async () => {
 // Tourist Trap's hammer spawn at 2989,3061 from the Shantay Pass (plan-13 live log): the hops walked to Draynor and on
 // to 3002,3133 before goTo found no route.
 const logs: string[] = [];
 const origLog = console.log;
 const routed: Array<{ x: number; z: number; level: number }> = [];
 const session: any = {
  sdk: { getState: () => ({ player: { worldX: 3304, worldZ: 3124, level: 0 }, inventory: [], equipment: [], skills: [] }) },
  tick: () => 0,
 };
 const world: any = { navigationGraph: () => ({ transports: [] }), route: () => ({ ok: false, reason: 'no_route' }) };
 const to = { x: 2989, z: 3061, level: 0 };
 const noRoute = { ok: false, reason: 'precondition', detail: 'no route to 2989,3061,0' };
 console.log = (msg?: unknown) => { logs.push(String(msg ?? '')); };
 try {
  const res = await (walkFar as any)(session, world, to, 100, { router: async (t: typeof to) => { routed.push(t); return noRoute; } });
  expect(res).toEqual(noRoute);
 } finally {
  console.log = origLog;
 }
 expect(routed).toEqual([to]);
 expect(logs.some(l => l.startsWith('QUEST_SWEEP_HOP '))).toBe(false);
 expect(logs.find(l => l.startsWith('QUEST_SWEEP_SPELL '))).toContain('"noRoute":true');
});

test('sweepPlanOutcome tells a proved no route from a search that ran out of budget or faulted', async () => {
 const { sweepPlanOutcome } = await import('../src/quest/sweep-travel');
 const from = { x: 3304, z: 3124, level: 0 }, to = { x: 2989, z: 3061, level: 0 }, acct = { items: [], counts: {}, coins: 0, skills: {}, quests: {} } as any;
 expect(await sweepPlanOutcome({ offThread: false, route: () => ({ ok: false, reason: 'no_route' }) } as any, from, to, acct)).toEqual({ plan: null, noRoute: true });
 expect(await sweepPlanOutcome({ offThread: false, route: () => ({ ok: false, reason: 'budget' }) } as any, from, to, acct)).toEqual({ plan: null, noRoute: false });
 const off = { offThread: true } as any;
 expect(await sweepPlanOutcome(off, from, to, acct, 5000, async () => ({ status: 'no_route', plan: null }))).toEqual({ plan: null, noRoute: true });
 expect(await sweepPlanOutcome(off, from, to, acct, 5000, async () => ({ status: 'timeout', plan: null }))).toEqual({ plan: null, noRoute: false });
 const origLog = console.log;
 console.log = () => {};
 try {
  expect(await sweepPlanOutcome(off, from, to, acct, 5000, async () => { throw Error('route worker failed'); })).toEqual({ plan: null, noRoute: false });
 } finally {
  console.log = origLog;
 }
});

test('OPT-022 sweep batching coalesces duplicate withdrawals, pre-stages shared hub items, and batches wearQuestKit', async () => {
 const { coalesceItems, prestageSharedHubItems, prestageBankHubItems, wearQuestKit } = await import('../src/quest/sweep');
 expect(coalesceItems([{ id: 563, count: 2 }, { id: 379, count: 4 }, { id: 563, count: 3 }, { id: 995, count: 0 }])).toEqual([
  { id: 563, count: 5 },
  { id: 379, count: 4 },
 ]);

 const hub = prestageSharedHubItems(
  'cook',
  ['desertrescue', 'prince'],
  { x: 3268, z: 3227, level: 0 },
  [{ id: 556, count: 3, name: 'Air rune', npcId: 553, npc: 'Aubury', tile: { x: 3253, z: 3401, level: 0 } }],
  [],
  [],
  5000,
  () => 99,
 );
 expect(hub.buys[0]!.count).toBeGreaterThanOrEqual(3);

 const banked = prestageBankHubItems(
  'cook',
  ['desertrescue'],
  { x: 3268, z: 3227, level: 0 },
  [],
  [{ id: 1854, count: 2 }],
  [],
  10,
 );
 expect(banked).toEqual([{ id: 1854, count: 1 }]);

 // wearQuestKit uses 5/t direct equip batching when session exposes direct+onTick+tick.
 let tick = 0;
 const cbs = new Set<() => void>();
 const inv = [
  { id: 1833, count: 1, slot: 0 },
  { id: 1835, count: 1, slot: 1 },
  { id: 1837, count: 1, slot: 2 },
 ];
 const worn: { id: number; count: number; slot: number }[] = [];
 const directs: unknown[] = [];
 const timer = startTickPump(() => { tick++; for (const cb of [...cbs]) cb(); });
 try {
  const s = {
   tick: () => tick,
   onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
   sdk: { getState: () => ({ inventory: inv }), getEquipment: () => worn },
   direct: async (a: { type: string; slot: number }) => {
    directs.push(a);
    const item = inv.find((x) => x.slot === a.slot);
    if (item) worn.push({ id: item.id, count: 1, slot: item.slot });
    return { success: true };
   },
  } as unknown as Session;
  expect(await wearQuestKit(s, [{ id: 1833, required: true }, { id: 1835, required: true }, { id: 1837, required: true }])).toBeNull();
  expect(directs).toHaveLength(3);
  expect(tick).toBeLessThanOrEqual(2);
 } finally {
  timer();
 }
});

test('OPT-022 buyFromShops hops immediately to next reachable seller on empty shelf instead of spinning 50t x 3', async () => {
 const { buyFromShops } = await import('../src/quest/sweep');
 let tick = 0;
 const cbs = new Set<() => void>();
 let openNpc = 0;
 const inv: { id: number; count: number }[] = [{ id: 995, count: 500 }];
 const timer = startTickPump(() => { tick++; for (const cb of [...cbs]) cb(); });
 const s: any = {
  tick: () => tick,
  onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
  sdk: {
   getState: () => ({
    player: { worldX: 3212, worldZ: 3415, level: 0 },
    inventory: inv,
    nearbyNpcs: [
     { id: 520, name: 'Seller A', distance: 1 },
     { id: 521, name: 'Seller B', distance: 1 },
    ],
    shop: {
     isOpen: openNpc > 0,
     shopItems: [{ id: 590, count: openNpc === 521 ? 1 : 0, name: 'Tinderbox' }],
    },
   }),
   getSkill: () => ({ level: 1 }),
  },
  bot: {
   openShop: async (n: { id: number }) => { openNpc = n.id; return { success: true }; },
   closeShop: async () => { openNpc = 0; return { success: true }; },
   buyFromShop: async (row: { id: number; count: number }, want: number) => {
    inv.push({ id: row.id, count: want });
    return { success: true };
   },
   openDoor: async () => ({ success: false }),
  },
 };
 const world: any = { offThread: true, route: () => ({ ok: true, cost: 0, legs: [] }) };
 try {
  const err = await buyFromShops(s, world, [{
   id: 590,
   name: 'Tinderbox',
   count: 1,
   npc: 'Seller A',
   npcId: 520,
   tile: { x: 3212, z: 3415, level: 0 },
   alts: [{ npc: 'Seller B', npcId: 521, tile: { x: 3212, z: 3415, level: 0 } }],
  }]);
  expect(err).toBeNull();
  expect(tick).toBeLessThan(20);
 } finally {
  timer();
 }
});

test('Monkey Madness in melee at Prayer 47 needs no prayer potion', async () => {
 const {prayerCovers}=await import('../src/quest/sweep');
 expect(prayerCovers('mm',47,true)).toBe(true);
 expect(prayerCovers('mm',47)).toBe(false);
});

test("an owned pickaxe takes the preset rune pickaxe's place when the Mining level uses it",async()=>{
 const {withOwnedAxe,withOwnedPickaxe}=await import('../src/quest/sweep');
 const base=new Map([[2325,1],[2351,2],[1275,1]]);
 // A bronze pickaxe in the bank: The Knight's Sword mines its blurite with it, no rune pickaxe bought.
 expect([...withOwnedPickaxe(base,[{id:1265,count:1}],15)]).toEqual([[2325,1],[2351,2],[1265,1]]);
 // The best usable one wins; a rune pickaxe at Mining 20 is not usable, the steel one is.
 expect(withOwnedPickaxe(base,[{id:1265,count:1},{id:1269,count:1},{id:1271,count:1}],20).has(1269)).toBe(true);
 // The preset's own pickaxe owned: it stays. A death took the only pickaxe: a bronze one, not a rune one for 96,000 coins.
 expect([...withOwnedPickaxe(base,[{id:1275,count:1}],50)]).toEqual([...base]);
 expect([...withOwnedPickaxe(base,[],50)]).toEqual([[2325,1],[2351,2],[1265,1]]);
 // The same rule for an axe: the preset names the kind of tool and not its price.
 expect([...withOwnedAxe(new Map([[1359,1]]),[],50)]).toEqual([[1351,1]]);
});

test('a rolled quest step packs the tries for its level: the Tourist Trap dart feathers', async () => {
    const { rollQuestPack, statRandomChance } = await import('../src/quest/sweep');
    // Fletching 13: floor(61*86/98) + floor(254*12/98) + 1 = 85 of 256; Fletching 99: 255 of 256.
    expect(statRandomChance(13, 61, 254)).toBe(85 / 256);
    expect(statRandomChance(99, 61, 254)).toBe(255 / 256);
    const base = new Map([[314, 40], [2349, 3]]);
    const level = (fletching: number) => (skill: string) => (skill === 'Fletching' ? fletching : 1);
    // Five tries cost 5 * 23 + 450 * (171/256)^5 = 175 expected ticks, the least (four 182, six 178, ten 238); the
    // all-99 preset's 40 feathers stay.
    expect([...rollQuestPack('desertrescue', base, level(13))]).toEqual([[314, 50], [2349, 3]]);
    expect(rollQuestPack('desertrescue', base, level(99)).get(314)).toBe(40);
    expect(rollQuestPack('tree', base, level(13)).get(314)).toBe(40);
});

test('Tourist Trap refills cover complete dart attempts through the risk threshold', async () => {
    const { refillTries, ROLL_PACK_RISK, statRandomChance } = await import('../src/quest/sweep-plan');
    for (let level = 10; level <= 99; level++) {
        const p = statRandomChance(level, 61, 254);
        const n = refillTries(p);
        expect((1 - p) ** n).toBeLessThanOrEqual(ROLL_PACK_RISK);
        expect((1 - p) ** (n - 1)).toBeGreaterThan(ROLL_PACK_RISK);
    }
    expect(refillTries(85 / 256)).toBe(10);
    expect(refillTries(1)).toBe(1);
});

test('a preset melee weapon the account does not own gives way to its best owned one: Holy Grail with Excalibur', async () => {
    const { withOwnedWeapon } = await import('../src/quest/sweep');
    // The strange wall of Horror from the Deep takes the bronze dagger: no other weapon replaces it.
    expect([...withOwnedWeapon(new Map([[1205, 1]]), [{ id: 1277, count: 1 }], () => 70, () => true, 'horror')]).toEqual([[1205, 1]]);
    const level = () => 99;
    const tradeable = (id: number) => id !== 35 && id !== 2402;
    // Hosted run 47509088364: "missing 1333:1" (rune scimitar) with Excalibur (35) in the pack, a bronze sword (1277) banked.
    const base = new Map([[1333, 1], [1963, 1]]);
    const out = withOwnedWeapon(base, [{ id: 35, count: 1 }, { id: 1277, count: 1 }], level, tradeable);
    expect(out.has(1333)).toBe(false);
    expect(out.get(35)).toBe(1);
    expect(out.get(1963)).toBe(1);
    // Owned: no change. No melee weapon owned: the preset's stays. A quest weapon (Silverlight, not tradeable) stays.
    expect([...withOwnedWeapon(base, [{ id: 1333, count: 1 }, { id: 35, count: 1 }], level, tradeable)]).toEqual([...base]);
    expect([...withOwnedWeapon(base, [{ id: 1963, count: 1 }], level, tradeable)]).toEqual([...base]);
    const silver = new Map([[2402, 1]]);
    expect([...withOwnedWeapon(silver, [{ id: 35, count: 1 }], level, tradeable)]).toEqual([[2402, 1]]);
    // Lost City's bronze axe (1351) chops Shamus's tree: an owned sword does not take its place.
    const axe = new Map([[1351, 1]]);
    expect([...withOwnedWeapon(axe, [{ id: 1277, count: 1 }], level, tradeable, 'zanaris')]).toEqual([[1351, 1]]);
    // Holy Grail's Entrana step drops and picks up Excalibur and speed-4 scimitars (1333/1331/1329): owned adamant or
    // mithril scimitars replace the rune scimitar when wieldable, unlisted weapons (bronze sword 1277) do not, and
    // Excalibur remains the fallback when no listed scimitar is owned.
    const grail = new Map([[1333, 1]]);
    const swords = [{ id: 1333, count: 1 }, { id: 35, count: 1 }];
    expect([...withOwnedWeapon(grail, swords, level, tradeable, 'grail')]).toEqual([[35, 1]]);
    expect([...withOwnedWeapon(grail, swords, level, tradeable, 'merlin')]).toEqual([[1333, 1]]);
    expect([...withOwnedWeapon(grail, [...swords, { id: 1329, count: 1 }], level, tradeable, 'grail')]).toEqual([[1329, 1]]);
    expect([...withOwnedWeapon(grail, [{ id: 1277, count: 1 }], level, tradeable, 'grail')]).toEqual([[1333, 1]]);
    expect([...withOwnedWeapon(grail, [{ id: 1331, count: 1 }, { id: 35, count: 1 }], level, tradeable, 'grail')]).toEqual([[1331, 1]]);
    expect([...withOwnedWeapon(grail, [{ id: 1329, count: 1 }, { id: 35, count: 1 }], level, tradeable, 'grail')]).toEqual([[1329, 1]]);
    expect([...withOwnedWeapon(grail, [{ id: 1277, count: 1 }, { id: 35, count: 1 }], level, tradeable, 'grail')]).toEqual([[35, 1]]);
    expect([...withOwnedWeapon(grail, [{ id: 1331, count: 1 }, { id: 35, count: 1 }], () => 20, tradeable, 'grail')]).toEqual([[35, 1]]);
});

test('a use row adds no slot when its ingredient is planned: a bucket filled at a sink holds one slot', async () => {
    const { gatherSlotRows } = await import('../src/quest/sweep');
    // Prince Ali Rescue (hosted run 47502486730): two buckets from spawns, each filled at a sink.
    const gathers = [
        { id: 434, count: 1, how: 'mine' as const },
        { id: 1925, count: 1, how: 'spawn' as const },
        { id: 1929, count: 1, how: 'use' as const },
        { id: 1925, count: 1, how: 'spawn' as const },
        { id: 1929, count: 1, how: 'use' as const },
        { id: 1927, count: 1, how: 'milk' as const },
    ];
    expect(gatherSlotRows(gathers, []).map((g) => g.id)).toEqual([434, 1925, 1925]);
    // A bucket from a shop holds the slot too; a bucket already held is in the pack, so the filled bucket counts.
    expect(gatherSlotRows([{ id: 1929, count: 1, how: 'use' as const }], [{ id: 1925, count: 1 }])).toEqual([]);
    expect(gatherSlotRows([{ id: 1929, count: 1, how: 'use' as const }], []).map((g) => g.id)).toEqual([1929]);
});

test('a shop the sweep visits anyway sells its other items with no detour: Prince Ali buys water where it buys the bar', async () => {
    const { visitedShopSeller } = await import('../src/quest/sweep');
    const { gatherPlan } = await import('../../core/src/gather');
    // Route-impact run 47503457967: the bronze bar (2349) comes from Shantay, which also sells buckets of water (1929).
    const shops = (id: number) => (({ 2349: ['Shantay Pass Shop'], 1929: ['Shantay Pass Shop', 'Jossik'] }) as Record<number, string[]>)[id] ?? [];
    const seller = (id: number) => (id === 1929 ? 400 : id === 2349 ? 400 : Infinity);
    const at = { x: 3030, z: 3300, level: 0 };
    const missing = [{ id: 2349, count: 1 }, { id: 1929, count: 2 }];
    const first = gatherPlan(missing, at, undefined, seller);
    expect(first.gathers.some((g) => g.id === 1929)).toBe(true);
    const shared = visitedShopSeller(first.still, shops, seller);
    expect(shared(1929)).toBe(0);
    expect(shared(1925)).toBe(Infinity);
    const second = gatherPlan(missing, at, undefined, shared);
    expect(second.gathers.some((g) => g.id === 1929 || g.id === 1925)).toBe(false);
    expect(second.still.filter((i) => i.id === 1929).reduce((n, i) => n + i.count, 0)).toBe(2);
    // No unsourced item: the seller is unchanged.
    expect(visitedShopSeller([], shops, seller)(1929)).toBe(400);
});

test('applyTeleRuneAdds counts all duplicate withdraw entries and preserves quest food rune reserves', async () => {
    const { applyTeleRuneAdds, trimTeleRuneAdds } = await import('../src/quest/sweep');
    const { slotsFor } = await import('../src/quest/sweep-plan');
    // tbwt s7 regression: bank holds 67 air runes (556), split across need (18) and combat tool (49) withdraw rows;
    // must sum both rows (67) instead of adding +3 on top of the first row and overdrawing 70 from 67.
    const tbwtWithdraw = [{ id: 556, count: 18 }, { id: 556, count: 49 }];
    applyTeleRuneAdds([{ id: 556, count: 3 }, { id: 563, count: 1 }], tbwtWithdraw, [], [{ id: 556, count: 67 }, { id: 563, count: 5 }], new Map([[556, 18]]), new Map());
    expect(tbwtWithdraw.filter((w) => w.id === 556).reduce((n, w) => n + w.count, 0)).toBe(67);
    expect(tbwtWithdraw.find((w) => w.id === 563)?.count).toBe(1);
    // ikov s8 regression: 563:1 in food (Varrock Teleport) must stay reserved when Camelot travel also wants 563:1.
    const ikovWithdraw = [{ id: 563, count: 1 }];
    applyTeleRuneAdds([{ id: 563, count: 1 }], ikovWithdraw, [], [{ id: 563, count: 5 }], new Map(), new Map([[563, 1]]));
    expect(ikovWithdraw.find((w) => w.id === 563)?.count).toBe(2);
    // demon Qual #14 (50727765108) regression: 6 bones + coins in pack (7 occupied -> 21 free), demon withdraws
    // 19 bones + required 563:1 + 554:1 (21 slots = 28/28). Adding optional Varrock tele (554:1, 556:3, 563:1)
    // overflows to 22 > 21; trimTeleRuneAdds removes 556:3 and reverts 563/554 back to required quest counts.
    const demonPack = [...Array.from({ length: 6 }, () => ({ id: 526, count: 1 })), { id: 995, count: 243 }];
    const demonWithdraw = [{ id: 526, count: 19 }, { id: 563, count: 1 }, { id: 554, count: 1 }];
    const demonNeed = new Map([[526, 25], [563, 1], [554, 1], [995, 1]]);
    const demonBank = [{ id: 526, count: 24 }, { id: 563, count: 19 }, { id: 554, count: 79 }, { id: 556, count: 101 }];
    const added = applyTeleRuneAdds([{ id: 554, count: 1 }, { id: 556, count: 3 }, { id: 563, count: 1 }], demonWithdraw, demonPack, demonBank, demonNeed, new Map());
    expect(added).toEqual([{ id: 554, count: 1 }, { id: 556, count: 3 }, { id: 563, count: 1 }]);
    expect(slotsFor(demonWithdraw, demonPack)).toBe(22); // overflows 21 free slots
    const trimmed = trimTeleRuneAdds(demonWithdraw, added);
    expect(trimmed).toEqual([{ id: 554, count: 1 }, { id: 556, count: 3 }, { id: 563, count: 1 }]);
    expect(demonWithdraw).toEqual([{ id: 526, count: 19 }, { id: 563, count: 1 }, { id: 554, count: 1 }]);
    expect(slotsFor(demonWithdraw, demonPack)).toBe(21); // fits 28/28 exactly, required quest runes preserved
});

test('teleRuneWork: the bank-view pass walks to the bank only for runes the pack and the withdraw rows lack', async () => {
    const { teleRuneWork } = await import('../src/quest/sweep');
    const bank = [{ id: 556, count: 40 }, { id: 563, count: 5 }];
    const falador = async () => [{ id: 556, count: 3 }, { id: 563, count: 1 }];
    const withdraw = [{ id: 1947, count: 10 }];
    expect(await teleRuneWork(falador, withdraw, [], bank, new Map(), new Map())).toBe(true);
    expect(withdraw).toEqual([{ id: 1947, count: 10 }]);
    expect(await teleRuneWork(falador, withdraw, [{ id: 556, count: 3 }, { id: 563, count: 1 }], bank, new Map(), new Map())).toBe(false);
    expect(await teleRuneWork(falador, [{ id: 556, count: 2 }], [{ id: 563, count: 1 }], bank, new Map(), new Map())).toBe(true);
    expect(await teleRuneWork(async () => [], withdraw, [], bank, new Map(), new Map())).toBe(false);
    // A bank short of the runes adds nothing (applyTeleRuneAdds).
    expect(await teleRuneWork(falador, withdraw, [], [{ id: 556, count: 3 }], new Map(), new Map())).toBe(false);
});

test('trimUnder66TeleRunes trims optional laws for scorpion and caps eadgar Air/Water reserves', async () => {
    const { trimUnder66TeleRunes } = await import('../src/quest/sweep');
    const scorpTwo = new Map([[563, 5], [556, 20], [555, 4]]);
    trimUnder66TeleRunes('scorpion', 64, 2, scorpTwo);
    expect(scorpTwo.get(563)).toBe(2);
    expect(scorpTwo.get(556)).toBe(20);
    const scorpZero = new Map([[563, 5], [556, 20], [555, 4]]);
    trimUnder66TeleRunes('scorpion', 64, 0, scorpZero);
    expect([...scorpZero]).toEqual([]);
    const scorp66 = new Map([[563, 5], [556, 20], [555, 4]]);
    trimUnder66TeleRunes('scorpion', 66, 2, scorp66);
    expect(scorp66.get(563)).toBe(5);
    const eadgarOne = new Map([[563, 3], [556, 9], [555, 3]]);
    trimUnder66TeleRunes('eadgar', 64, 1, eadgarOne);
    expect(Object.fromEntries(eadgarOne)).toEqual({ 563: 1, 556: 3, 555: 1 });
    const trollThree = new Map([[563, 6], [554, 6]]);
    trimUnder66TeleRunes('trolllove', 64, 3, trollThree);
    expect(Object.fromEntries(trollThree)).toEqual({ 563: 2, 554: 2 });
});

test('heckelIO masks reserved quest runes from walkFar route planning', async () => {
    const { fakeGame } = await import('../../core/test/fakegame');
    const g = fakeGame({ x: 2493, z: 3478, level: 0 });
    g.state.nearbyNpcs = [];
    g.state.inventory = [{ id: 563, count: 1, slot: 0 }, { id: 556, count: 9, slot: 1 }];
    const seenAir: number[] = [];
    const seenLaw: number[] = [];
    const world = {
        blockedDoors: () => [],
        route: (_from: Tile, to: Tile, acct: { counts?: Record<string, number> }) => {
            seenAir.push(acct.counts?.airrune ?? 0);
            seenLaw.push(acct.counts?.lawrune ?? 0);
            return { ok: true as const, cost: 1, legs: [{ kind: 'walk' as const, to, tolerance: 2 }] };
        },
    };
    try {
        const reserve = new Map([[563, 1], [556, 9]]);
        await heckelIO(g as unknown as Session, world, reserve).travel({ x: 2493, z: 3488, level: 0 });
        expect(seenAir.length).toBeGreaterThan(0);
        expect(seenAir.every((n) => n === 0)).toBe(true);
        expect(seenLaw.every((n) => n === 0)).toBe(true);
    } finally {
        g.stop();
    }
});

test('reservedUpcomingExitLaws counts upcoming QUEST_EXIT_RUNES laws for unlocked Magic levels', async () => {
    const { reservedUpcomingExitLaws } = await import('../src/quest/sweep');
    expect(reservedUpcomingExitLaws(['tbwt', 'zanaris', 'crest'], 30)).toBe(0);
    expect(reservedUpcomingExitLaws(['tbwt', 'zanaris', 'crest'], 31)).toBe(1);
    expect(reservedUpcomingExitLaws(['zanaris', 'biohazard'], 51)).toBe(3);
});

test('withExitRunes stages optional Iban Blast kit for Regicide at Magic >= 50 while trimming sharks to fit 28 slots', () => {
    const food = sweepNeeds(sweepPreset('regicide'), true, 'regicide');
    const base = sweepNeeds(sweepPreset('regicide'), false, 'regicide');
    const out = withExitRunes(base, food, 'regicide', 51);
    expect(out.base.get(563)).toBe(5);
    expect(out.food.get(1409)).toBe(1);
    expect(out.food.get(560)).toBe(15);
    expect(out.food.get(554)).toBe(75);
    expect(out.food.get(385)).toBe(8);
});

test('stageQuestTeleRunes stages Scorpion Catcher and early-XP teleport runes only when spendable laws and coins cover them', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    const scorp = new Map([[995, 268], [563, 3], [556, 11], [555, 1], [554, 1]]);
    stageQuestTeleRunes('scorpion', 45, 7, 1000, scorp);
    expect(Object.fromEntries(scorp)).toEqual({ 995: 268, 563: 6, 556: 22, 555: 3, 554: 1 });

    const scorpTight = new Map([[995, 268], [563, 3], [556, 11], [555, 1], [554, 1]]);
    stageQuestTeleRunes('scorpion', 45, 3, 1000, scorpTight);
    expect(scorpTight.get(563)).toBe(3);

    const hunt = new Map<number, number>();
    stageQuestTeleRunes('hunt', 45, 5, 1000, hunt);
    expect(Object.fromEntries(hunt)).toEqual({ 563: 2, 556: 6, 554: 1, 555: 1 });

    const murderLowMagic = new Map<number, number>();
    stageQuestTeleRunes('murder', 40, 5, 1000, murderLowMagic);
    expect(murderLowMagic.size).toBe(0);

    const blackknightZeroLaw = new Map<number, number>();
    stageQuestTeleRunes('blackknight', 45, 0, 1000, blackknightZeroLaw);
    expect(blackknightZeroLaw.size).toBe(0);

    const viking = new Map<number, number>();
    stageQuestTeleRunes('viking', 45, 2, 1000, viking);
    expect(Object.fromEntries(viking)).toEqual({ 563: 1, 556: 5 });

    const vikingLowMagic = new Map<number, number>();
    stageQuestTeleRunes('viking', 44, 5, 1000, vikingLowMagic);
    expect(vikingLowMagic.size).toBe(0);

    const vikingZeroLaw = new Map<number, number>();
    stageQuestTeleRunes('viking', 99, 0, 1000, vikingZeroLaw);
    expect(vikingZeroLaw.size).toBe(0);
});

test('an empty purse leaves no owned teleport rune of the Grand Tree in the bank', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    const base = new Map<number, number>(), food = new Map([[556, 250], [563, 2]]);
    stageQuestTeleRunes('grandtree', 59, 27, 29, base, food, {
        pack: [], bank: [{ id: 563, count: 27 }, { id: 556, count: 186 }, { id: 554, count: 44 }], reserve: new Map(), melee: true,
    });
    expect(Object.fromEntries(base)).toEqual({ 563: 2, 556: 6, 554: 2 });
    expect(food.has(556)).toBe(false);
});

test('the casts of the Grand Tree leave the runes of the next kit whole', async () => {
    const { stageQuestTeleRunes, nextStepKit, withNextKitHolds } = await import('../src/quest/sweep-plan');
    const kit = [{ id: 946, amount: 1 }, { id: 561, amount: 7 }, { id: 554, amount: 28 }];
    const play = (fires: number, natures = 7) => {
        const bank = [{ id: 946, count: 1 }, { id: 561, count: natures }, { id: 554, count: fires }, { id: 563, count: 27 }, { id: 556, count: 186 }];
        const base = new Map<number, number>();
        stageQuestTeleRunes('grandtree', 59, 27, 1600, base, new Map(), { pack: [], bank, reserve: withNextKitHolds(kit, [], bank), melee: true });
        return { fires: base.get(554) ?? 0, kit: nextStepKit(kit, [], bank, [...base].map(([id, count]) => ({ id, count })), 20).items };
    };
    const whole = [{ id: 946, count: 1 }, { id: 561, count: 7 }, { id: 554, count: 28 }];
    expect(play(28)).toEqual({ fires: 0, kit: whole });
    expect(play(29)).toEqual({ fires: 1, kit: whole });
    expect(play(44)).toEqual({ fires: 2, kit: whole });
    // A bank that lacks another part of the kit holds nothing back for it.
    expect(play(29, 6)).toEqual({ fires: 2, kit: [] });
});

test('an empty purse leaves no owned earth rune of Holy Grail in the bank, and a missing one is not staged', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    const kit: [number, number][] = [[563, 9], [556, 37], [555, 4]];
    const staged = (bank: { id: number; count: number }[]) => {
        const base = new Map(kit);
        stageQuestTeleRunes('grail', 59, 18, 110, base, new Map(), { pack: [], bank, reserve: new Map() });
        return [...base];
    };
    expect(staged([{ id: 557, count: 10 }])).toEqual([...kit, [557, 1]]);
    expect(staged([])).toEqual(kit);
});

test('a quest that may have to buy its teleport runes stages none below 500 coins', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    for (const quest of ['blackknight', 'murder', 'hunt', 'viking', 'scorpion']) {
        const poor = new Map<number, number>(), able = new Map<number, number>();
        stageQuestTeleRunes(quest, 45, 5, 499, poor);
        stageQuestTeleRunes(quest, 45, 5, 500, able);
        expect(poor.size).toBe(0);
        expect(able.size).toBeGreaterThan(0);
    }
});

test('the melee Grand Tree leaves air for the trip to the tree after both return casts', async () => {
    const { stageQuestTeleRunes, stagingReserve, spendableTeleBudget } = await import('../src/quest/sweep');
    const bank = [{ id: 563, count: 85 }, { id: 556, count: 192 }, { id: 554, count: 45 }];
    for (const melee of [true, false]) {
        const base = new Map<number, number>(), food = new Map([[556, 250], [563, 2]]);
        stageQuestTeleRunes('grandtree', 58, 77, 7328, base, food, { pack: [], bank, reserve: new Map(), melee });
        const reserve = stagingReserve(base, food);
        expect(reserve.get(563)).toBe(2);
        expect(reserve.get(554)).toBe(2);
        expect(reserve.get(556)).toBe(melee ? 6 : 250);
        const budget = spendableTeleBudget({ skills: { magic: 58 }, varps: {}, items: [] }, bank,
            [{ id: 556, count: melee ? 6 : 192 }], [], base, food, id => id === 556 ? 'airrune' : undefined);
        expect(budget.bank).toEqual(melee ? [{ id: 556, count: 186 }] : []);
    }
});

test('stageQuestTeleRunes stages the Varrock Teleports of The Grand Tree from owned runes only', async () => {
    const { stageQuestTeleRunes, fenkRuneHolds, sweepReserveLaws } = await import('../src/quest/sweep');
    const staged = (magic: number, laws: number, bank: { id: number; count: number }[], reserve = new Map<number, number>()) => {
        const base = new Map<number, number>();
        stageQuestTeleRunes('grandtree', magic, laws, 1000, base, new Map(), { pack: [], bank, reserve });
        return base;
    };
    const runes = (law: number, fire: number, air: number) => [{ id: 563, count: law }, { id: 554, count: fire }, { id: 556, count: air }];
    // 86 laws with 62 held for a later row: both casts.
    expect(staged(44, 24, runes(86, 31, 169))).toEqual(new Map([[563, 2], [556, 6], [554, 2]]));
    expect(staged(44, 1, runes(1, 31, 169))).toEqual(new Map([[563, 1], [556, 3], [554, 1]]));
    // Live FastHaggis: 52 laws with 62 held for craft-flax leave no spendable law, and the 2 casts come before the hold.
    expect(Math.max(0, 52 - sweepReserveLaws([], 44, { WALK_RESERVE_COUNTS: 'lawrune:62' }))).toBe(0);
    expect(staged(44, 0, runes(52, 31, 169), fenkRuneHolds(44, { QUEST_CHAIN_NEXT: undefined }))).toEqual(new Map([[563, 2], [556, 6], [554, 2]]));
    // The exit laws of the chain's next quest stay.
    expect(staged(44, 0, runes(52, 31, 169), new Map([[563, 51]]))).toEqual(new Map([[563, 1], [556, 3], [554, 1]]));
    // No fire rune, no law, or no spell level: nothing is staged, so no shop trip is made for a rune.
    expect(staged(44, 24, runes(86, 0, 169)).size).toBe(0);
    expect(staged(44, 0, runes(0, 31, 169)).size).toBe(0);
    expect(staged(24, 24, runes(86, 31, 169)).size).toBe(0);
});

test('a quest that casts one teleport more than once stages each cast that spendable laws and owned runes cover', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    const staged = (quest: string, magic: number, laws: number, owned: [number, number, number]) => {
        const base = new Map<number, number>(), food = needs(presetFor(quest), true, quest);
        const bank = [563, 556, 554].map((id, i) => ({ id, count: owned[i]! }));
        // No coins: an owned rune costs none.
        stageQuestTeleRunes(quest, magic, laws, 0, base, food, { pack: [], bank, reserve: new Map() });
        return { base: Object.fromEntries(base), laws: (base.get(563) ?? 0) + (food.get(563) ?? 0) };
    };
    expect(staged('fluffs', 43, 9, [9, 50, 5])).toEqual({ base: { 563: 2, 556: 6, 554: 2 }, laws: 2 });
    expect(staged('rj', 43, 9, [9, 50, 5])).toEqual({ base: { 563: 3, 556: 9, 554: 3 }, laws: 3 });
    expect(staged('fishingcompo', 45, 9, [9, 50, 0])).toEqual({ base: { 563: 2, 556: 10 }, laws: 2 });
    // The laws that a later row holds stay in the bank, and a short rune gives fewer casts instead of a shop trip.
    expect(staged('rj', 43, 2, [40, 50, 5]).base).toEqual({ 563: 2, 556: 6, 554: 2 });
    expect(staged('rj', 43, 9, [9, 4, 5]).base).toEqual({ 563: 1, 556: 3, 554: 1 });
    expect(staged('fluffs', 43, 9, [9, 50, 0])).toEqual({ base: {}, laws: 1 });
    expect(staged('fishingcompo', 44, 9, [9, 50, 0]).base).toEqual({});
    expect(staged('fluffs', 43, 0, [40, 50, 5]).base).toEqual({});
});

test('a leg casts only the teleport sets above the one that the last leg keeps', async () => {
    const { castable, countAboveKeep } = await import('../src/quest/teleport-runes');
    const { castRunes } = await import('../src/quest/barcrawl');
    const comp = 'magic:varrock_teleport', keep = castRunes([comp]);
    const pack = (sets: number) => (id: number) => ({ 563: 1, 556: 3, 554: 1 } as Record<number, number>)[id]! * sets || 0;
    expect([1, 2, 3].map(sets => castable(comp, countAboveKeep(pack(sets), keep), [], 25))).toEqual([false, true, true]);
    expect(castable(comp, countAboveKeep(pack(1)), [], 25)).toBe(true);
});

test('Holy Grail leaves its weapons in the bank when the account can cast each teleport', async () => {
    const { grailBankWeapons } = await import('../src/quest/sweep-plan');
    const kit = new Map([[563, 8]]);
    const owned = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;
    const full = { 35: 1, 1329: 1, 563: 11, 556: 67, 555: 8 };
    expect(grailBankWeapons('grail', false, 63, kit, owned(full))).toEqual([35, 1329]);
    // A resumed quest can hold the sword already, and a short account walks past the dock.
    expect(grailBankWeapons('grail', true, 63, kit, owned(full))).toEqual([]);
    expect(grailBankWeapons('grail', false, 44, kit, owned(full))).toEqual([]);
    expect(grailBankWeapons('grail', false, 63, kit, owned({ ...full, 563: 7 }))).toEqual([]);
    expect(grailBankWeapons('grail', false, 63, kit, owned({ ...full, 556: 20 }))).toEqual([]);
    // Without Excalibur the Lady of the Lake gives it, which is work of its own.
    expect(grailBankWeapons('grail', false, 63, kit, owned({ ...full, 35: 0 }))).toEqual([]);
    expect(grailBankWeapons('hero', false, 63, kit, owned(full))).toEqual([]);
});

test('Holy Grail packs one owned earth rune for Lumbridge Teleport', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    const staged = (earth: number, magic: number) => {
        const base = new Map<number, number>();
        stageQuestTeleRunes('grail', magic, 9, 1000, base, undefined, { pack: [], bank: [{ id: 557, count: earth }], reserve: new Map() });
        return Object.fromEntries(base);
    };
    expect(staged(4, 45)).toEqual({ 557: 1 });
    expect(staged(0, 45)).toEqual({});
    expect(staged(4, 30)).toEqual({});
});

test('a quest takes the runes of one cast from the bank only above the runes that a later row holds', async () => {
    const { bankCastKit } = await import('../src/quest/teleport-runes');
    const comp = 'magic:varrock_teleport', bank = [{ id: 563, count: 7 }, { id: 556, count: 40 }, { id: 554, count: 2 }];
    const rows = (kit: { id: number; amount: number }[]) => new Map(kit.map(r => [r.id, r.amount]));
    expect(rows(bankCastKit(comp, 25, bank, new Map([[563, 6]])))).toEqual(new Map([[563, 1], [556, 3], [554, 1]]));
    expect(bankCastKit(comp, 25, bank, new Map([[563, 7]]))).toEqual([]);
    expect(bankCastKit(comp, 24, bank)).toEqual([]);
    expect(bankCastKit(comp, 25, bank.slice(0, 2))).toEqual([]);
});

test('Romeo & Juliet starts at the door of Juliet, who starts the quest', () => {
    expect(presetFor('rj').position).toEqual({ x: 3161, z: 3441, level: 0 });
});

test('stageQuestTeleRunes moves the preset teleport runes out of food, so a reserved law rune stays in the bank', async () => {
    const { stageQuestTeleRunes } = await import('../src/quest/sweep');
    // quest_hunt carries 2 law, 6 air, 1 fire and 1 water rune; needs() puts them in food.
    const food = needs(presetFor('hunt'), true, 'hunt');
    expect(food.get(563)).toBe(2);
    const base = new Map<number, number>();
    const bank = [{ id: 563, count: 3 }, { id: 556, count: 50 }, { id: 554, count: 50 }, { id: 555, count: 50 }];
    // 3 laws owned, 1 reserved for the next quest's exit: 2 spendable.
    stageQuestTeleRunes('hunt', 45, 2, 1000, base, food);
    const quest = plan(base, [], bank).withdraw;
    const meal = mealPlan(food, [], bank, quest, base);
    const laws = [...quest, ...meal].filter((i) => i.id === 563).reduce((n, i) => n + i.count, 0);
    expect(laws).toBe(2);
    const airs = [...quest, ...meal].filter((i) => i.id === 556).reduce((n, i) => n + i.count, 0);
    expect(airs).toBe(6);
});

test('lawShopCanSupply and trimUnder66TeleRunes avoid empty live Law-rune shelves for scorpion and zanaris', async () => {
    const { lawShopCanSupply, trimUnder66TeleRunes } = await import('../src/quest/sweep');
    const noneEmpty = new Set<number>();
    const lawEmpty = new Set<number>([563]);
    expect(lawShopCanSupply(65, noneEmpty, 'localhost:8888', 1)).toBe(false);
    expect(lawShopCanSupply(69, lawEmpty, 'localhost:8888', 1)).toBe(false);
    expect(lawShopCanSupply(69, noneEmpty, 'localhost:8888', 0)).toBe(true);
    expect(lawShopCanSupply(69, noneEmpty, undefined, 0)).toBe(true);
    expect(lawShopCanSupply(69, noneEmpty, 'rs-sdk-demo.fly.dev', 0)).toBe(false);
    expect(lawShopCanSupply(69, noneEmpty, 'rs-sdk-demo.fly.dev', 0.25)).toBe(true);
    expect(lawShopCanSupply(93, noneEmpty, 'rs-sdk-demo.fly.dev', 0.25, true)).toBe(false);

    const scorpLiveZero = new Map([[563, 3], [554, 1], [555, 1], [556, 11], [995, 268]]);
    trimUnder66TeleRunes('scorpion', 69, 0, scorpLiveZero, false);
    expect(Object.fromEntries(scorpLiveZero)).toEqual({ 995: 268 });

    const zanarisZero = new Map([[563, 1], [556, 3], [557, 1], [952, 1]]);
    trimUnder66TeleRunes('zanaris', 69, 0, zanarisZero, false);
    expect(Object.fromEntries(zanarisZero)).toEqual({ 952: 1 });

    const zanarisOne = new Map([[563, 1], [556, 3], [557, 1]]);
    trimUnder66TeleRunes('zanaris', 69, 1, zanarisOne, false);
    expect(Object.fromEntries(zanarisOne)).toEqual({ 563: 1, 556: 3, 557: 1 });
});

// Live HaggisBTW plan-52: the Magic Guild read 786 laws, then 0 on each open for 4 hours, and the sweep waited for its 2 laws twice.
test('shelfTaken sees a shelf that another player empties on each restock', async () => {
    const { shelfTaken } = await import('../src/quest/sweep-plan');
    const { appendShopSeen } = await import('../../core/src/shop-seen');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const base = mkdtempSync(join(tmpdir(), 'shelf-taken-')), min = 60_000;
    const open = (at: number, laws: number) => appendShopSeen('live', { at, tick: 1, bot: 'x', shop: 'magic-guild-store', items: laws ? [{ id: 563, name: 'Law rune', count: laws }] : [] }, base);
    const taken = (now: number) => shelfTaken('NoSuchPracticeBot', 'Magic Guild Store', 563, 300, now, base);
    try {
        open(0, 786);
        open(100 * min, 0);
        expect(taken(100 * min)).toBe(false);
        open(102 * min, 0);
        expect(taken(102 * min)).toBe(false);
        open(105 * min, 0);
        expect(taken(105 * min)).toBe(true);
        expect(taken(600 * min)).toBe(false);
        open(106 * min, 3);
        expect(taken(106 * min)).toBe(false);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('mergeShopAndToolMissing avoids double-counting p.missing items already totaled in toolPlan', async () => {
    const { mergeShopAndToolMissing } = await import('../src/quest/sweep-plan');
    const merged = mergeShopAndToolMissing(
        [{ id: 554, count: 31 }, { id: 233, count: 1 }, { id: 558, count: 10 }],
        [{ id: 554, count: 331 }, { id: 556, count: 249 }, { id: 558, count: 5 }],
        new Set([554, 233]),
    );
    expect(merged).toEqual([
        { id: 554, count: 331 },
        { id: 233, count: 1 },
        { id: 558, count: 15 },
        { id: 556, count: 249 },
    ]);
});

test('resolveHorrorCastRunes avoids depleted live Death/Blood shelves and preserves Death runes for Crest/Watch Tower', async () => {
    const { resolveHorrorCastRunes } = await import('../src/quest/sweep');

    // Live server, Magic 69, 31 Death + 60 Chaos owned, reserveDeaths=25 -> switches from 560:40 to 562:50 + elemental floors.
    const liveChaos = resolveHorrorCastRunes(
        new Map([[560, 40], [556, 200]]),
        [{ id: 560, count: 31 }, { id: 562, count: 60 }],
        69,
        { liveServer: true, reserveDeaths: 25, coins: 10000 },
    );
    expect(Object.fromEntries(liveChaos)).toEqual({ 556: 200, 562: 50, 554: 120, 555: 100, 557: 100 });

    // Live server, Magic 69, no Blood/Death/Chaos and Chaos not buyable -> falls back to 558:80 (Mind runes) + elemental floors.
    const liveMind = resolveHorrorCastRunes(
        new Map([[560, 40], [556, 200]]),
        [{ id: 560, count: 10 }, { id: 558, count: 100 }],
        69,
        { liveServer: true, reserveDeaths: 25, chaosBuyable: false },
    );
    expect(Object.fromEntries(liveMind)).toEqual({ 556: 200, 558: 80, 554: 120, 555: 100, 557: 100 });

    // Live server, Magic 72, coins under the 50-chaos budget (horrorChaosCoins: 2,350) and < 50 Chaos -> 558:80.
    const lowCoinsMind = resolveHorrorCastRunes(
        new Map([[560, 40], [556, 200]]),
        [{ id: 560, count: 31 }, { id: 562, count: 10 }, { id: 558, count: 157 }],
        72,
        { liveServer: true, reserveDeaths: 25, coins: 2000 },
    );
    expect(Object.fromEntries(lowCoinsMind)).toEqual({ 556: 200, 558: 80, 554: 120, 555: 100, 557: 100 });

    // Live server, Magic 75 with 40 Blood runes owned -> keeps Blood runes (565:40).
    const liveBlood = resolveHorrorCastRunes(
        new Map([[565, 40], [556, 200]]),
        [{ id: 565, count: 40 }],
        75,
        { liveServer: true, reserveDeaths: 25 },
    );
    expect(Object.fromEntries(liveBlood)).toEqual({ 556: 200, 565: 40 });

    // Live server, Magic 69, 70 Death runes owned with reserveDeaths=25 -> keeps Death runes (560:40).
    const liveDeathOwned = resolveHorrorCastRunes(
        new Map([[560, 40], [556, 200]]),
        [{ id: 560, count: 70 }],
        69,
        { liveServer: true, reserveDeaths: 25 },
    );
    expect(Object.fromEntries(liveDeathOwned)).toEqual({ 556: 200, 560: 40 });

    // Local practice server with reserveDeaths=0 and non-empty shops -> keeps 560:40 unchanged.
    const localKeep = resolveHorrorCastRunes(
        new Map([[560, 40], [556, 200]]),
        [{ id: 560, count: 10 }],
        69,
        { liveServer: false, reserveDeaths: 0 },
    );
    expect(Object.fromEntries(localKeep)).toEqual({ 556: 200, 560: 40 });
});

test('the Horror bolt kit takes the elemental runes the account owns from the floor up', async () => {
    const { HORROR_CHAOS_FLOOR, horrorElementalNeed, resolveHorrorCastRunes } = await import('../src/quest/sweep');
    const live = { liveServer: true, reserveDeaths: 25, coins: 10000 };
    const base = new Map([[565, 40], [556, 200], [555, 100], [557, 100], [554, 100]]);
    // The Lundail buy less the teleports of the steel nails, the gold ring and the lighthouse: no rune is short.
    const owned = [{ id: 562, count: 50 }, { id: 556, count: 189 }, { id: 555, count: 116 }, { id: 557, count: 114 }];
    const need = resolveHorrorCastRunes(new Map(base), owned, 91, live);
    expect(need.get(562)).toBe(50);
    for (const [id, n] of need) if (id !== 554) expect(owned.find((i) => i.id === id)!.count).toBeGreaterThanOrEqual(n);
    // Below the floor the shop buy fills the pack to the full count.
    expect(horrorElementalNeed(556, 200, HORROR_CHAOS_FLOOR[556]! - 1, true)).toBe(200);
    expect(horrorElementalNeed(556, 200, HORROR_CHAOS_FLOOR[556]!, true)).toBe(HORROR_CHAOS_FLOOR[556]!);
    expect(horrorElementalNeed(556, 200, 400, true)).toBe(200);
    // One earth rune spent by a teleport after the shop (live DeadHaggis: `withdraw short 557:1`) starts no second trip.
    expect(horrorElementalNeed(557, 100, 99, true)).toBe(96);
    // Fire has no floor (a staff supplies it), and the mind rune kit keeps its full counts.
    expect(horrorElementalNeed(554, 120, 119, true)).toBe(120);
    expect(horrorElementalNeed(556, 200, 189, false)).toBe(200);
});

test('Throne of Miscellania banks on Etceteria from Rellekka and takes its coins and exit runes there', async () => {
    const { ETCETERIA_BANK, MISC_ISLE_COINS, miscIsleBankNeeds, questIsleBank } = await import('../src/quest/sweep');
    const { FLOWER_TARGET_COINS } = await import('../../../scripts/generated/quest-misc');
    expect(questIsleBank('misc', { x: 2660, z: 3670, level: 0 })).toEqual(ETCETERIA_BANK);
    expect(questIsleBank('misc', { x: 2506, z: 3866, level: 1 })).toEqual(ETCETERIA_BANK);
    // The Al Kharid bank, Seers' Village and a cellar below Rellekka keep the nearest bank; so does each other quest.
    for (const at of [{ x: 3269, z: 3166, level: 0 }, { x: 2727, z: 3493, level: 0 }, { x: 2665, z: 10040, level: 0 }]) {
        expect(questIsleBank('misc', at)).toBeUndefined();
    }
    expect(questIsleBank('viking', { x: 2660, z: 3670, level: 0 })).toBeUndefined();
    expect(MISC_ISLE_COINS).toBeGreaterThanOrEqual(FLOWER_TARGET_COINS + 30);
    const base = new Map([[1635, 1], [995, 30]]);
    const bank = [{ id: 995, count: 9000 }, { id: 563, count: 81 }, { id: 556, count: 150 }];
    expect(Object.fromEntries(miscIsleBankNeeds(base, [], bank, 95, { lawrune: 80 }))).toEqual({ 1635: 1, 995: MISC_ISLE_COINS, 563: 1, 556: 5 });
    expect(Object.fromEntries(miscIsleBankNeeds(base, [], bank, 95, { lawrune: 81 }))).toEqual({ 1635: 1, 995: MISC_ISLE_COINS });
    expect(Object.fromEntries(miscIsleBankNeeds(base, [], [{ id: 995, count: 500 }], 95, undefined))).toEqual({ 1635: 1, 995: 30 });
});

test('the south end of the post-quest lighthouse basement needs the iron ladder', async () => {
    const { leaveLighthouse } = await import('../src/quest/sweep-travel');
    const player = { worldX: 2516, worldZ: 9988, level: 1 };
    const callbacks = new Set<() => void>();
    const locs: number[] = [];
    let tick = 0;
    const s = {
        tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        sdk: { getState: () => ({ player: { ...player }, nearbyLocs: [], nearbyNpcs: [], nearbyPlayers: [],
            skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }] }) },
        direct: async (action: any) => {
            if (action.type === 'walkTo') Object.assign(player, { worldX: action.x, worldZ: action.z });
            if (action.type === 'interactLoc') {
                locs.push(action.locId);
                if (action.locId === 4412) Object.assign(player, { worldX: 2509, worldZ: 3637, level: 0 });
                if (action.locId === 4577) player.worldZ = 3635;
                if (action.locId === 4615) player.worldX = 2599;
            }
            return { success: true };
        },
    } as any;
    const timer = startTickPump(() => { tick++; for (const cb of callbacks) cb(); });
    try {
        expect(await leaveLighthouse(s)).toEqual({ ok: true });
        expect(locs).toEqual([4412, 4577, 4615]);
    } finally { timer(); }
});

test('a sweep that comes down the stairs of the lighthouse goes on out of it', async () => {
    const { leaveBelowStairs } = await import('../src/quest/sweep-travel');
    const player = { worldX: 2441, worldZ: 4600, level: 0 }, callbacks = new Set<() => void>(), locs: number[] = [];
    let tick = 0;
    const s = {
        tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        sdk: { getState: () => ({ player: { ...player }, nearbyLocs: [], nearbyNpcs: [], nearbyPlayers: [],
            skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }] }) },
        direct: async (action: any) => {
            if (action.type === 'walkTo') Object.assign(player, { worldX: action.x, worldZ: action.z });
            if (action.type === 'interactLoc') {
                locs.push(action.locId);
                if (action.locId === 4577) Object.assign(player, { worldX: 2509, worldZ: 3635 });
                if (action.locId === 4615) player.worldX = 2599;
            }
            return { success: true };
        },
    } as any;
    const timer = startTickPump(() => { tick++; for (const cb of callbacks) cb(); });
    try {
        expect(await leaveBelowStairs(s)).toEqual({ ok: true });
        expect(locs).toEqual([4577, 4615]);
    } finally { timer(); }
});

test('leaveLighthouse waits out the 1-tick teleport at (2509,3636) after inPreHouse without re-triggering inHouse', async () => {
    const { leaveLighthouse } = await import('../src/quest/sweep-travel');
    let tick = 0;
    const callbacks = new Set<() => void>();
    const player = { worldX: 2445, worldZ: 4596, level: 0 };
    const sent: any[] = [];
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        sdk: {
            getState: () => ({
                player: { ...player },
                nearbyLocs: [
                    { id: 4577, x: 2445, z: 4596 },
                    { id: 4577, x: 2509, z: 3636 },
                    { id: 4615, x: 2596, z: 3608 },
                ],
                nearbyNpcs: [],
                nearbyPlayers: [],
                skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }],
            }),
        },
        direct: async (action: any) => {
            sent.push(action);
            if (action.type === 'interactLoc' && action.x === 2445 && action.z === 4596) {
                player.worldX = 2509; player.worldZ = 3636;
            } else if (action.type === 'walkTo') {
                player.worldX = 2595; player.worldZ = 3608;
            } else if (action.type === 'interactLoc' && action.x === 2596 && action.z === 3608) {
                player.worldX = 2599; player.worldZ = 3608;
            }
            return { success: true };
        },
        ended: new Promise(() => {}),
    } as any;
    let exitedPreDoor = false;
    const timer = startTickPump(() => {
        tick++;
        if (exitedPreDoor && player.worldX === 2509 && player.worldZ === 3636) {
            player.worldZ = 3635;
        }
        if (player.worldX === 2509 && player.worldZ === 3636) exitedPreDoor = true;
        for (const cb of callbacks) cb();
    });
    try {
        const res = await leaveLighthouse(s);
        expect(res).toEqual({ ok: true });
        expect(sent.some((a) => a.type === 'interactLoc' && a.x === 2509 && a.z === 3636)).toBe(false);
        expect(sent.some((a) => a.type === 'interactLoc' && a.x === 2596 && a.z === 3608)).toBe(true);
    } finally {
        timer();
    }
});

test('a stop on the basalt rocks goes on from that rock: south to the shore, or north to the lighthouse', async () => {
    const { crossBasaltRocks, leaveLighthouse } = await import('../src/quest/sweep-travel');
    const jumps: Record<number, [number, number]> = { 4553: [2522, 3599], 4551: [2522, 3594], 4554: [2515, 3611], 4556: [2514, 3616], 4558: [2514, 3620] };
    // The bridge that is not mended yet: a slip in its gap (4615) ends on 2598, from where no click reaches the west half.
    jumps[4615] = [2598, 3608];
    for (const [way, clicks] of [['south', [4553, 4551]], ['north', [4554, 4556, 4558]], ['bridge', [4615]]] as const) {
        let tick = 0;
        const callbacks = new Set<() => void>();
        const player = way === 'bridge' ? { worldX: 2595, worldZ: 3608, level: 0 } : { worldX: 2519, worldZ: 3609, level: 0 };
        const sent: number[] = [];
        const act = async (id: number) => { sent.push(id); [player.worldX, player.worldZ] = jumps[id]!; return { success: true }; };
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            client: {},
            bot: { interactLoc: (l: { id: number }) => act(l.id) },
            sdk: { getState: () => ({ tick, player: { ...player }, nearbyLocs: [], nearbyNpcs: [], gameMessages: [], inventory: [], equipment: [], skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }] }), getInventory: () => [], getEquipment: () => [] },
            direct: async (a: any) => {
                if (a.type === 'interactLoc') return act(a.locId);
                if (a.type === 'walkTo') { player.worldX = a.x; player.worldZ = a.z; }
                return { success: true };
            },
            ended: new Promise(() => {}),
        } as any;
        const stop = startTickPump(() => { tick++; for (const cb of callbacks) cb(); });
        try {
            if (way !== 'north') expect(await leaveLighthouse(s)).toEqual({ ok: true });
            else await crossBasaltRocks(s, { route: () => { throw Error('no far walk from a rock'); } } as any, { x: 2506, z: 3633 });
        } finally { stop(); }
        expect(sent).toEqual([...clicks]);
        if (way === 'north') expect(player.worldZ).toBeGreaterThan(3620);
        else expect([player.worldX, player.worldZ]).toEqual(way === 'south' ? [2522, 3594] : [2598, 3608]);
    }
}, 30_000);

test('trimUnder66TeleRunes trims optional laws for fishingcompo, vampire, and dig when live Law shelves are empty', async () => {
    const { trimUnder66TeleRunes } = await import('../src/quest/sweep');
    for (const q of ['fishingcompo', 'vampire', 'dig'] as const) {
        const base = new Map([[563, 2], [554, 1]]);
        trimUnder66TeleRunes(q, 72, 0, base, false);
        expect(base.has(563)).toBe(false);
        expect(base.get(554)).toBe(1);
    }
    const horrorSrc = readFileSync(resolve(import.meta.dir, '../../../scripts/generated/quest-horror.ts'), 'utf8');
    expect(horrorSrc).toContain("if (from('mother'))");
});

test('buyFromShops keeps buying subsequent items from an open alt shop instead of returning to an empty primary seller', async () => {
    const { buyFromShops } = await import('../src/quest/sweep-travel');
    const { resetDrainedShopsForTest, isShopItemDrained } = await import('../../core/src/shop-memory');
    resetDrainedShopsForTest();
    try {
        let tick = 0;
        let shopOpen = false;
        let currentNpcId = 0;
        let shopStock: Record<number, Array<{ id: number; name: string; count: number }>> = {
            583: [{ id: 557, name: 'Earth rune', count: 0 }, { id: 562, name: 'Chaos rune', count: 0 }],
            461: [{ id: 557, name: 'Earth rune', count: 500 }, { id: 562, name: 'Chaos rune', count: 500 }],
        };
        const inv = [{ id: 995, count: 5000 }];
        const opens: number[] = [];
        const callbacks = new Set<() => void>();
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            sdk: {
                getState: () => ({
                    player: { worldX: 3012, worldZ: 3259, level: 0 },
                    inventory: inv,
                    skills: [{ name: 'Magic', level: 72 }],
                    nearbyNpcs: [
                        { index: 1, id: 583, name: 'Betty', distance: 2, x: 3012, z: 3259 },
                        { index: 2, id: 461, name: 'Magic Store owner', distance: 2, x: 3012, z: 3259 },
                    ],
                    nearbyLocs: [],
                    shop: shopOpen ? { isOpen: true, shopItems: shopStock[currentNpcId] ?? [] } : { isOpen: false },
                }),
                getSkill: () => ({ level: 72, baseLevel: 72 }),
            },
            bot: {
                openShop: async (npc: any) => {
                    opens.push(npc.id);
                    currentNpcId = npc.id;
                    shopOpen = true;
                    return { success: true };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
                buyFromShop: async (row: any, want: number) => {
                    const items = shopStock[currentNpcId]!;
                    const entry = items.find((i) => i.id === row.id);
                    const take = Math.min(want, entry?.count ?? 0);
                    if (entry) entry.count -= take;
                    const heldRow = inv.find((i) => i.id === row.id);
                    if (heldRow) heldRow.count += take;
                    else inv.push({ id: row.id, count: take });
                    return { success: take > 0 };
                },
            },
        } as any;
        const fakeWorld = { offThread: true, route: () => ({ ok: true, cost: 0, legs: [] }) } as any;
        const timer = startTickPump(() => { tick++; for (const cb of callbacks) cb(); });
        try {
            const err = await buyFromShops(s, fakeWorld, [
                {
                    id: 557, count: 10, name: 'Earth rune', npcId: 583, npc: 'Betty', tile: { x: 3012, z: 3259, level: 0 },
                    alts: [{ npc: 'Magic Store owner', npcId: 461, tile: { x: 3012, z: 3259, level: 0 } }],
                },
                {
                    id: 562, count: 10, name: 'Chaos rune', npcId: 583, npc: 'Betty', tile: { x: 3012, z: 3259, level: 0 },
                    alts: [{ npc: 'Magic Store owner', npcId: 461, tile: { x: 3012, z: 3259, level: 0 } }],
                },
            ]);
            expect(err).toBeNull();
            // Opened Betty once, hopped to Magic Store owner once, then stayed in Magic Store owner for Chaos runes (never reopened Betty).
            expect(opens).toEqual([583, 461]);
            expect(isShopItemDrained(583, 557)).toBe(true);
        } finally {
            timer();
        }
    } finally {
        resetDrainedShopsForTest();
    }
});

test('castable and hasNoTeleportCargo block standard teleports while carrying quest cargo (4033/1842)', async () => {
    const { castable, hasNoTeleportCargo } = await import('../src/quest/teleport-runes');
    const runesOnly = (id: number) => (id === 563 ? 5 : id === 556 ? 20 : id === 554 ? 5 : 0);
    expect(hasNoTeleportCargo(runesOnly)).toBe(false);
    expect(castable('magic:varrock_teleport', runesOnly, [], 99)).toBe(true);

    const withMonkey = (id: number) => (id === 4033 ? 1 : runesOnly(id));
    expect(hasNoTeleportCargo(withMonkey)).toBe(true);
    expect(castable('magic:varrock_teleport', withMonkey, [], 99)).toBe(false);

    const withBarrel = (id: number) => (id === 1842 ? 1 : runesOnly(id));
    expect(hasNoTeleportCargo(withBarrel)).toBe(true);
    expect(castable('magic:varrock_teleport', withBarrel, [], 99)).toBe(false);
});

test('inKoscheiArena and leaveKoscheiArena detect and exit level-2 Koschei arena via ladder 4188', async () => {
    const { inKoscheiArena, leaveKoscheiArena } = await import('../src/quest/sweep-travel');
    expect(inKoscheiArena({ worldX: 2654, worldZ: 10068, level: 2 })).toBe(true);
    expect(inKoscheiArena({ worldX: 2666, worldZ: 3694, level: 0 })).toBe(false);

    let pos = { worldX: 2670, worldZ: 10097, level: 2 };
    const callbacks = new Set<() => void>();
    const s = {
        tick: () => 1,
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        sdk: {
            getState: () => ({
                player: pos,
                nearbyLocs: pos.worldZ > 9000
                    ? [{ id: 4188, name: 'Ladder', x: 2671, z: 10098, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] }]
                    : [],
            }),
        },
        direct: async (a: any) => {
            if (a.type === 'interactLoc' && a.locId === 4188) {
                pos = { worldX: 2666, worldZ: 3694, level: 0 };
            }
            return { success: true };
        },
        bot: { walkTo: async () => ({ success: true }) },
    } as any;
    const timer = startTickPump(() => { for (const cb of callbacks) cb(); });
    try {
        expect(await leaveKoscheiArena(s)).toEqual({ ok: true, moved: true });
        expect(await leaveKoscheiArena(s)).toEqual({ ok: true, moved: false });
    } finally {
        timer();
    }
});

test('inRellekkaTown and recoverLowHpInRellekka drink Longhall tankards, drop empties, and emit wait_offline=105 until safe HP', async () => {
    expect(inRellekkaTown({ worldX: 2666, worldZ: 3694, level: 0 })).toBe(true);
    expect(inRellekkaTown({ worldX: 2658, worldZ: 3675, level: 0 })).toBe(true);
    expect(inRellekkaTown({ worldX: 2666, worldZ: 3694, level: 2 })).toBe(false);
    expect(inRellekkaTown({ worldX: 2727, worldZ: 3493, level: 0 })).toBe(false);

    let tick = 1;
    let pos = { worldX: 2727, worldZ: 3493, level: 0 };
    let hp = 3;
    let inv: Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: { text: string; opIndex: number }[] }> = [];
    let ground: Array<{ id: number; x: number; z: number }> = [];
    const callbacks = new Set<() => void>();
    const actions: any[] = [];
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        sdk: {
            getState: () => ({ player: { ...pos, hp }, groundItems: ground }),
            getInventory: () => inv,
            getSkill: (k: string) => (k === 'Hitpoints' ? { level: hp, baseLevel: 99 } : { level: 1, baseLevel: 1 }),
        },
        direct: async (a: any) => {
            actions.push(a);
            if (a.type === 'pickupItem' && a.itemId === RELLEKKA_TANKARD_FULL) {
                ground = ground.filter(g => !(g.id === a.itemId && g.x === a.x && g.z === a.z));
                inv = [...inv, { id: RELLEKKA_TANKARD_FULL, name: 'Beer', count: 1, slot: inv.length, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] }];
            } else if (a.type === 'useInventoryItem') {
                const idx = inv.findIndex(i => i.slot === a.slot && i.id === RELLEKKA_TANKARD_FULL);
                if (idx >= 0) {
                    hp += 4;
                    inv[idx] = { id: RELLEKKA_TANKARD_EMPTY, name: 'Tankard', count: 1, slot: a.slot };
                }
            } else if (a.type === 'dropItem') {
                inv = inv.filter(i => i.slot !== a.slot);
            }
            return { success: true };
        },
    } as any;
    const timer = startTickPump(() => { tick++; for (const cb of callbacks) cb(); });
    try {
        // Outside Rellekka: immediate no-op.
        expect(await recoverLowHpInRellekka(s)).toEqual({ ok: true });

        // Inside Rellekka with held food covering the gap: immediate no-op.
        pos = { worldX: 2658, worldZ: 3675, level: 0 };
        inv = [{ id: 329, name: 'Salmon', count: 2, slot: 0 }];
        expect(await recoverLowHpInRellekka(s)).toEqual({ ok: true });

        // Inside Rellekka at 3 HP with ground tankard at (2658,3676): drinks -> 7 HP, drops empty, asks wait_offline=105.
        inv = [];
        hp = 3;
        ground = [{ id: RELLEKKA_TANKARD_FULL, x: RELLEKKA_TANKARD_SPAWN.x, z: RELLEKKA_TANKARD_SPAWN.z }];
        const resWait = await recoverLowHpInRellekka(s);
        expect(resWait.ok).toBe(false);
        expect(parseWaitOffline(resWait.detail ?? '')).toBe(105);
        expect(hp).toBe(7);
        expect(inv).toEqual([]);
        expect(actions.map(a => a.type)).toEqual(['pickupItem', 'useInventoryItem', 'dropItem']);

        // Next respawn cycle reaching >= RELLEKKA_EXIT_MIN_HP (11 -> 15): returns ok=true.
        hp = RELLEKKA_EXIT_MIN_HP - 3;
        ground = [{ id: RELLEKKA_TANKARD_FULL, x: RELLEKKA_TANKARD_SPAWN.x, z: RELLEKKA_TANKARD_SPAWN.z }];
        const resOk = await recoverLowHpInRellekka(s);
        expect(resOk).toEqual({ ok: true });
        expect(hp).toBe(RELLEKKA_EXIT_MIN_HP + 1);
        expect(inv).toEqual([]);
    } finally {
        timer();
    }
});

test('sellerInRange allows a destination-side seller across sea instead of falling back to a mainland alt', async () => {
    const { sellerInRange } = await import('../src/quest/sweep-travel');
    const betty = { x: 3012, z: 3260, level: 0 };
    const jiminua = { x: 2767, z: 3122, level: 0 };
    const timfraku = { x: 2782, z: 3086, level: 0 };
    const yanilleBank = { x: 2613, z: 3092, level: 0 };
    expect(sellerInRange(betty, jiminua)).toBe(false);
    expect(sellerInRange(betty, jiminua, yanilleBank)).toBe(false);
    expect(sellerInRange(betty, jiminua, timfraku)).toBe(true);
});

test('shopPlan does not consolidate closer primary shops onto a farther non-primary seller', async () => {
    const { shopPlan } = await import('../src/quest/sweep');
    const catherby = { x: 2807, z: 3441, level: 0 };
    const jatix = { npc: 'Jatix', npcId: 587, tile: { x: 2899, z: 3427, level: 0 }, stock: 3 };
    const kortan = { npc: 'Kortan', npcId: 591, tile: { x: 2615, z: 3292, level: 0 }, stock: 500 };
    const sigmund = { npc: 'Sigmund The Merchant', npcId: 1282, tile: { x: 2641, z: 3680, level: 0 }, stock: 10 };
    const item = (id: number) =>
        id === 233 ? { debugname: 'pestle_and_mortar', name: 'Pestle and mortar', cost: 4 }
            : id === 227 ? { debugname: 'vial_water', name: 'Vial of water', cost: 2 }
                : undefined;
    const sellers: Record<string, typeof jatix[]> = {
        pestle_and_mortar: [jatix, sigmund],
        vial_water: [kortan, sigmund],
    };
    const res = shopPlan(
        [{ id: 233, count: 1 }, { id: 227, count: 1 }],
        catherby,
        item,
        (d: string) => sellers[d]?.[0] ?? null,
        (d: string) => sellers[d] ?? [],
    );
    expect(res.buys.map((b: any) => b.npc)).toEqual(['Jatix', 'Kortan']);
});

test('a nearer seller whose live shelf is camped goes after a farther stocked one, and one never stocked goes last',async()=>{
 const {sellersByTravel,sellerStockChance}=await import('../src/quest/sweep');
 const {appendShopSeen}=await import('../../core/src/shop-seen');
 const {mkdtempSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const falador={x:2965,z:3380,level:0};
 const sellers=[{npc:'Jatix',title:"Jatix's Herblore Shop.",tile:{x:2899,z:3427,level:0}},{npc:'Betty',title:"Betty's Magic Emporium.",tile:{x:3012,z:3259,level:0}},{npc:'Aemad',title:"Aemad's Adventuring Supplies.",tile:{x:2614,z:3293,level:0}}];
 // With no chance the order is by travel alone.
 expect(sellersByTravel(sellers,falador).map(s=>s.npc)).toEqual(['Jatix','Betty','Aemad']);
 const base=mkdtempSync(join(tmpdir(),'seller-stock-'));
 try{
  const last=1_000_000_000,now=last+13*3_600_000;
  // Jatix's vial stocked on 5 of 30 live opens, all older than the window; Aemad's on 0 of 4; Betty never opened.
  for(let i=0;i<30;i++) appendShopSeen('live',{at:last-(29-i)*60_000,tick:i,bot:'Solo',shop:'jatixs-herblore-shop',items:[{id:229,name:'Vial',count:i%6===0?1:0}]},base);
  for(let i=0;i<4;i++) appendShopSeen('live',{at:now-i*60_000,tick:i,bot:'Solo',shop:'aemads-adventuring-supplies',items:[{id:229,name:'Vial',count:0}]},base);
  const chance=(s:{title:string})=>sellerStockChance('Solo',s.title,229,now,base);
  expect(chance(sellers[0]!)).toBeCloseTo(5/30);
  expect(chance(sellers[1]!)).toBe(1);
  expect(chance(sellers[2]!)).toBe(0);
  // From Falador Jatix is 66 tiles and Betty 121. Jatix's 5 expected misses cost 5 * SHOP_RETRY_TICKS (12) = 60: 126.
 expect(sellersByTravel(sellers,falador,undefined,undefined,chance).map(s=>s.npc)).toEqual(['Betty','Jatix','Aemad']);
  // From Taverley Jatix is 13 tiles and Betty 181: 73 < 181, so the camped shelf stays first. A miss there costs a
  // logged-out wait and a relog, not the walk to Betty.
  expect(sellersByTravel(sellers,{x:2895,z:3440,level:0},undefined,undefined,chance).map(s=>s.npc)).toEqual(['Jatix','Betty','Aemad']);
 }finally{rmSync(base,{recursive:true,force:true});}
});

test('a melee kill gather wields the best melee weapon owned, unless the account wears it or owns none', async () => {
 const {armMeleeKills}=await import('../src/quest/sweep');
 type Gather=Parameters<typeof armMeleeKills>[0][number];
 const maxed=(k:string)=>({Attack:99,Strength:99,Defence:99} as Record<string,number>)[k]??1;
 const plan=():Gather[]=>[{id:288,count:3,how:'kill' as const},{id:1957,count:2,how:'pick' as const},{id:526,count:5,how:'kill' as const,kit:'ranged' as const}];
 // Goblin Diplomacy's goblin mail: the banked mithril scimitar beats the bronze sword, and only the melee kill takes it.
 const gathers=plan();
 expect(armMeleeKills(gathers,[{id:1277,count:1},{id:1329,count:1},{id:841,count:1}],[],maxed)).toBe(1329);
 expect(gathers.map((g)=>g.weapon)).toEqual([1329,undefined,undefined]);
 // Worn already: nothing to take from the bank.
 const worn=plan();
 expect(armMeleeKills(worn,[{id:1277,count:1}],[{id:1329,count:1}],maxed)).toBeUndefined();
 expect(worn[0]!.weapon).toBeUndefined();
 // A staff and a bow are no melee weapon; a plan with no melee kill takes nothing.
 expect(armMeleeKills(plan(),[{id:1387,count:1},{id:841,count:1}],[],maxed)).toBeUndefined();
 expect(armMeleeKills([{id:1957,count:2,how:'pick'}],[{id:1329,count:1}],[],maxed)).toBeUndefined();
});

test('a kit with no free slot leaves the extra kill weapon in the bank when a melee weapon is worn', async () => {
 const {armMeleeKills,leaveKillWeapon}=await import('../src/quest/sweep-plan');
 type Gather=Parameters<typeof armMeleeKills>[0][number];
 const maxed=()=>99;
 // Eadgar's Ruse: the account wears Excalibur (35), and the banked rune axe (1359) rates higher for the five chickens.
 const plan=()=>{
  const gathers:Gather[]=[{id:2138,count:5,how:'kill'}];
  expect(armMeleeKills(gathers,[{id:1359,count:1}],[{id:35,count:1}],maxed)).toBe(1359);
  return {gathers,withdraw:[{id:954,count:1},{id:1359,count:1}]};
 };
 const armed=plan();
 expect(leaveKillWeapon(armed.gathers,armed.withdraw,1359,[{id:35,count:1}],maxed)).toBe(true);
 expect(armed.withdraw).toEqual([{id:954,count:1}]);
 expect(armed.gathers[0]!.weapon).toBeUndefined();
 // A worn staff does not kill by hand: the weapon stays in the kit.
 const mage=plan();
 expect(leaveKillWeapon(mage.gathers,mage.withdraw,1359,[{id:1387,count:1}],maxed)).toBe(false);
 expect(mage.withdraw).toHaveLength(2);
 expect(mage.gathers[0]!.weapon).toBe(1359);
});

test('each quest kit that fills the pack has an item to leave when one slot is short', async () => {
 const plan=await import('../src/quest/sweep-plan');
 const {trimTeleRuneAdds}=await import('../src/quest/sweep');
 type Item={id:number;count:number};
 type Kit={need:number[];extra:Item[];tele?:Item[]};
 const LAW=563,AIR=556,FIRE=554;
 // The kits with at most two free slots in the whole route: the quest items, the rest of the withdrawal and the teleport runes in it.
 const kits:Record<string,Kit>={
  eadgar:{need:[2015,1511,1947,590,233,227,207,946,2114],extra:[{id:333,count:3}],tele:[{id:LAW,count:3},{id:AIR,count:6}]},
  demon:{need:[526],extra:[],tele:[{id:LAW,count:2},{id:FIRE,count:2},{id:AIR,count:3}]},
  priestperil:{need:[1925,1436],extra:[{id:333,count:1}],tele:[{id:LAW,count:3},{id:AIR,count:9},{id:FIRE,count:3}]},
  hauntedmine:{need:[560,562],extra:[{id:385,count:21}]},
  dragon:{need:[2347,995,1265,1925],extra:[],tele:[{id:LAW,count:7},{id:AIR,count:21}]},
  ikov:{need:[33,946,225],extra:[{id:329,count:2}],tele:[{id:LAW,count:2},{id:AIR,count:8}]},
  regicide:{need:[884,954,841,590,233,1931,3211,1759,1409],extra:[{id:329,count:6},{id:333,count:2}],tele:[{id:LAW,count:5},{id:AIR,count:3}]},
  crest:{need:[2365,1603,175],extra:[{id:385,count:12}],tele:[{id:LAW,count:8}]},
 };
 for(const [quest,{need:ids,extra,tele=[]}] of Object.entries(kits)){
  const need=new Map(ids.map((id)=>[id,1]));
  const kit=():Item[]=>[...ids.map((id)=>({id,count:1})),...extra,...tele].map((i)=>({...i}));
  const fight=plan.fightMeals(quest,99);
  const food=plan.sturdyFoodTrim(kit(),need,fight,99,99);
  const less=plan.fightMealTrim(kit(),need,fight,'input capacity short: free 24, required 25');
  const runes=trimTeleRuneAdds(kit(),tele);
  expect([quest,food.length+runes.length>0||less!==undefined]).toEqual([quest,true]);
  // The items that the quest itself names stay.
  expect([...food,...runes].some((i)=>need.has(i.id))).toBe(false);
 }
 const sharks=[{id:560,count:22},{id:385,count:21}];
 const short=(free:number,required:number)=>plan.fightMealTrim(sharks,new Map(),9,`input capacity short: free ${free}, required ${required}`);
 expect(short(24,25)).toEqual([{id:560,count:22},{id:385,count:20}]);
 expect(short(24,27)).toBeUndefined();
 expect(plan.fightMealTrim([{id:385,count:5}],new Map(),9,'input capacity short: free 24, required 25')).toBeUndefined();
});

test('a quest before a fight quest banks the meals above that fight', async () => {
 const plan=await import('../src/quest/sweep-plan');
 const trout=[{id:995,count:843},...Array.from({length:21},()=>({id:333,count:1}))], none=new Map<number,number>();
 expect(plan.chainMealSurplus(trout,none,0,4)).toEqual([{id:333,count:17}]);
 // The smallest meals go first, and a meal that the quest needs stays.
 expect(plan.chainMealSurplus([{id:385,count:4},{id:333,count:3}],none,0,4)).toEqual([{id:333,count:3}]);
 expect(plan.chainMealSurplus([{id:333,count:5}],new Map([[333,1]]),0,4)).toEqual([]);
 // A quest with its own fight and a quest without a next fight have their own meal rules.
 expect(plan.chainMealSurplus(trout,none,7,7)).toEqual([]);
 expect(plan.chainMealSurplus(trout,none,0,0)).toEqual([]);
});

test('a full pack banks the meals above the fight before the bank stop fails', async () => {
 const plan=await import('../src/quest/sweep-plan');
 const need=new Map([[995,12000]]), short=(free:number,required:number)=>`input capacity short: free ${free}, required ${required}`;
 const meals=[{id:995,count:12000},{id:385,count:7},{id:1891,count:5},{id:329,count:6}];
 // Eighteen meals for a fight of seven: the smallest go, one for each missing slot.
 expect(plan.fightMealSurplus(meals,[],need,7,short(9,10))).toEqual([{id:1891,count:1}]);
 expect(plan.fightMealSurplus(meals,[],need,7,short(3,10))).toEqual([{id:1891,count:5},{id:329,count:2}]);
 // The seven of the fight stay, and so do a quest item and a pack that has room.
 expect(plan.fightMealSurplus([{id:385,count:7}],[],need,7,short(9,10))).toEqual([]);
 expect(plan.fightMealSurplus([{id:1891,count:3}],[{id:385,count:7}],new Map([[1891,3]]),7,short(9,10))).toEqual([]);
 expect(plan.fightMealSurplus([{id:1891,count:3}],[{id:385,count:7}],need,7,short(9,10))).toEqual([{id:1891,count:1}]);
 expect(plan.fightMealSurplus(meals,[],need,0,short(9,10))).toEqual([]);
});

test('a kit weapon that the bank stop wore at once is not missing after the gathers', async () => {
 const plan=await import('../src/quest/sweep-plan');
 const need=new Map([[1329,1],[950,1]]), wear=[{id:1329,required:true}], worn=[{id:1329,count:1}], pack=[{id:950,count:1}];
 expect(plan.missingAfterGather(need,pack,worn,wear,undefined,1329)).toEqual([]);
 expect(plan.missingAfterGather(need,pack,worn,wear)).toEqual([{id:1329,count:1}]);
 expect(plan.missingAfterGather(need,pack,[],wear,undefined,1329)).toEqual([{id:1329,count:1}]);
});

test('a bare quest takes off the weapon that its kill gather wielded', async () => {
 const {bareAfterGathers}=await import('../src/quest/sweep-plan');
 // MoreHaggis order, plan-17-tourist-trap seeds 7 and 9: the sweep went bare, the feather kills wielded the bronze
 // sword (1277), and the camp guards jailed the player on the walk to the slave ("Oi You with the weapon").
 const desertKit=[{id:1833},{id:1835},{id:1837}];
 expect(bareAfterGathers('desertrescue',1277,[{id:1277,count:1},{id:1833,count:1}],desertKit)).toEqual([1277]);
 // Not worn any more, no kill weapon, a quest that is not bare, or a weapon that the quest kit wears: nothing comes off.
 expect(bareAfterGathers('desertrescue',1277,[{id:1833,count:1}],desertKit)).toEqual([]);
 expect(bareAfterGathers('desertrescue',undefined,[{id:1277,count:1}],desertKit)).toEqual([]);
 expect(bareAfterGathers('goblin',1277,[{id:1277,count:1}],[])).toEqual([]);
 expect(bareAfterGathers('desertrescue',1277,[{id:1277,count:1}],[{id:1277}])).toEqual([]);
});

test('the staging tour puts each buy where the gather tour passes it, keeps gather inputs first, and keeps the split tour when it is shorter',async()=>{
 const {stageTour}=await import('../src/quest/sweep');
 const t=(x:number,z:number)=>({x,z,level:0});
 const buy=(id:number,npc:string,tile:{x:number,z:number,level:number})=>({id,count:1,name:npc,npcId:id,npc,tile});
 const names=(steps:any[])=>steps.map((x)=>('buys' in x?'B:'+x.buys.map((b:any)=>b.npc).join(','):'G:'+x.gathers.map((g:any)=>g.id).join(',')));
 // Dragon Slayer from the Ardougne bank (route chain 50221659778 seed 7): planks and the clay chain near the bank, the
 // Catherby and Burthorpe shops to the north, the bowl and Varrock on the way east to the start. The gathers keep
 // their plan order.
 const start=t(2655,3283),end=t(3190,3358);
 const gathers=[{id:960,count:3,how:'spawn' as const},{id:434,count:1,how:'mine' as const},{id:1791,count:1,how:'use' as const}];
 const sets=[[t(2556,3573)],[t(2629,3145)],[t(3087,3409)]];
 const buys=[buy(1907,'Tostig',t(2906,3537)),buy(301,'Harry',t(2834,3445)),buy(950,'Thessalia',t(3207,3416))];
 const tour=stageTour(buys,gathers,start,end,sets,new Set<number>());
 expect(tour.joint).toBeLessThan(tour.split);
 expect(names(tour.steps)).toEqual(['G:960,434','B:Harry,Tostig','G:1791','B:Thessalia']);
 // A buy that a gather uses stays before every gather.
 const tools=stageTour(buys,gathers,start,end,sets,new Set([950]));
 expect('buys' in tools.steps[0]! && tools.steps[0].buys.some((b:any)=>b.npc==='Thessalia')).toBe(true);
 // Every shop at the start: the joint tour gains less than STAGE_TOUR_MIN_GAIN tiles, and the split tour is kept.
 const near=[buy(1907,'Tostig',t(2656,3283)),buy(301,'Harry',t(2657,3283))];
 const split=stageTour(near,gathers,start,end,sets,new Set<number>());
 expect(split.split-split.joint).toBeLessThan(20);
 expect(names(split.steps)).toEqual(['B:Tostig,Harry','G:960,434,1791']);
 // stageTourInputs pins recipe inputs of gathers (even if also a top-level buy omitted from subStill) before gathers.
 const {stageTourInputs,nearestBank,nearestBanks,crossesWhiteWolfMountain}=await import('../src/quest/sweep');
 const pinned=stageTourInputs([{id:1929,count:1,how:'use' as const},{id:1761,count:1,how:'combine' as const}],new Set([1265]));
 expect(pinned.has(1265)).toBe(true);
 expect(pinned.has(1925)).toBe(true);
 expect(pinned.has(434)).toBe(true);
 expect(pinned.has(1929)).toBe(true);
 // Taverley (2924,3485) picks Falador West Bank (2947,3368) over Catherby Bank (2809,3441) across White Wolf Mountain.
 const taverley=t(2924,3485);
 expect(crossesWhiteWolfMountain(taverley,t(2809,3441))).toBe(true);
 expect(crossesWhiteWolfMountain(taverley,t(2947,3368))).toBe(false);
 expect(crossesWhiteWolfMountain(t(2815,3440),t(2809,3441))).toBe(false);
 expect(nearestBanks(taverley)[0]).toMatchObject({x:2947,z:3368,level:0});
 expect(nearestBank(taverley)).toMatchObject({x:2947,z:3368,level:0});
 expect(nearestBanks(t(2815,3440))[0]).toMatchObject({x:2809,z:3441,level:0});
});

test('useStageTour accepts reversed [gathers, buys] tours (Dragon Slayer / Jungle Potion) and Rising Sun Barmaid supplies 1907 near Falador',async()=>{
 const {stageTour,useStageTour}=await import('../src/quest/sweep');
 const {NPC_SOURCES,gatherPlan}=await import('../../core/src/gather');
 const t=(x:number,z:number)=>({x,z,level:0});
 const buy=(id:number,npc:string,tile:{x:number,z:number,level:number})=>({id,count:1,name:npc,npcId:id,npc,tile});
 // Reversed [gathers, buys] tour (Dragon Slayer from Falador West Bank: Kandarin gathers before Varrock silk).
 const gathers=[{id:960,count:3,how:'spawn' as const},{id:434,count:1,how:'mine' as const},{id:301,count:1,how:'spawn' as const}];
 const sets=[[t(2556,3573)],[t(2629,3145)],[t(2608,3397)]];
 const silk=[buy(950,'Thessalia',t(3204,3417))];
 const rev=stageTour(silk,gathers,t(2945,3368),t(3190,3358),sets,new Set<number>());
 expect(rev.steps).toHaveLength(2);
 expect('gathers' in rev.steps[0]!).toBe(true);
 expect('buys' in rev.steps[1]!).toBe(true);
 expect(rev.split-rev.joint).toBeGreaterThanOrEqual(20);
 expect(useStageTour(rev)).toBe(true);
 // Default [buys, gathers] split tour with no gain is not used as a joint tour.
 expect(useStageTour({steps:[{buys:silk},{gathers}],split:500,joint:500})).toBe(false);
 expect(useStageTour({steps:[{gathers},{buys:silk}],split:500,joint:490})).toBe(false);
 expect(useStageTour(null)).toBe(false);
 // Falador Rising Sun Inn Barmaid (736 at 2957,3370) beats Burthorpe Tostig (2906,3537) for Wizard's mind bomb (1907).
 expect(NPC_SOURCES[1907]).toMatchObject({npc:736,name:'Barmaid',tile:{x:2957,z:3370,level:0},coins:2,yields:1});
 const fromFally=gatherPlan([{id:1907,count:1}],t(2945,3368),()=>[],()=>169);
 expect(fromFally.gathers).toEqual([{id:1907,count:1,how:'npc'}]);
 expect(fromFally.still).toEqual([]);
 // Starting right beside Burthorpe Tostig (sold distance 5 < Barmaid distance 167) keeps the shop buy.
 const fromBurthorpe=gatherPlan([{id:1907,count:1}],t(2906,3537),()=>[],()=>5);
 expect(fromBurthorpe.gathers).toEqual([]);
 expect(fromBurthorpe.still).toEqual([{id:1907,count:1}]);
});

test('sameSideSpawnsFirst gathers start-side spawns before crossing White Wolf Mountain to west shops and quest start',async()=>{
 const {sameSideSpawnsFirst,HECKEL_DUST}=await import('../src/quest/sweep');
 const {gatherTourTiles}=await import('../../../packages/core/src/gather');
 const t=(x:number,z:number,level=0)=>({x,z,level});
 // Plague City from Falador East Bank: Heckel Funch (upstairs 2493,3488,1 + ground) and Edmond (2568,3333) are west.
 // Snape grass (231) spawns only on Hobgoblin Peninsula (east), so it runs first; water buckets (use) and spade (west spawn) stay after.
 const start=t(3013,3355),end=t(2568,3333),heckel=[t(2493,3488,1),HECKEL_DUST.ground];
 const gathers=[
  {id:1929,count:4,how:'use' as const},
  {id:952,count:1,how:'spawn' as const},
  {id:231,count:1,how:'spawn' as const},
 ];
 const sets=gathers.map((g)=>gatherTourTiles(g,[end,start]));
 const split=sameSideSpawnsFirst(gathers,start,heckel,end,sets);
 expect(split.before.map((g)=>g.id)).toEqual([231]);
 expect(split.after.map((g)=>g.id)).toEqual([1929,952]);
 // When an early shop sits on the start side (Varrock/Falador), or start and end are on the same side, nothing moves before buys.
 expect(sameSideSpawnsFirst(gathers,start,[...heckel,t(3212,3424)],end,sets).before).toEqual([]);
 expect(sameSideSpawnsFirst(gathers,t(2615,3332),heckel,end,sets).before).toEqual([]);
 expect(sameSideSpawnsFirst(gathers,start,[],end,sets).before).toEqual([]);
 expect(sameSideSpawnsFirst(gathers,t(3013,3355,1),heckel,end,sets).before).toEqual([]);
});

test('stagingReserve protects food teleport runes during staging walks while leaving extra travel runes spendable', async () => {
 const { stagingReserve } = await import('../src/quest/sweep');
 const { accountWithoutReserve } = await import('../src/quest/sweep-travel');
 const eadgarNeed = questNeeds(questPreset('eadgar'), false, 'eadgar');
 const eadgarFood = questNeeds(questPreset('eadgar'), true, 'eadgar');
 // Eadgar's 3 Falador Teleports (563:3, 556:9, 555:3) live in `food`, while Sharks (385) stay unreserved.
 expect(eadgarNeed.has(563)).toBe(false);
 expect([eadgarFood.get(563), eadgarFood.get(556), eadgarFood.get(555)]).toEqual([3, 9, 3]);
 const res = stagingReserve(eadgarNeed, eadgarFood);
 expect([res.get(563), res.get(556), res.get(555)]).toEqual([3, 9, 3]);
 expect(res.has(385)).toBe(false);
 // With only Eadgar's 3 Falador Teleports in pack, accountWithoutReserve withholds all of them from walkFar.
 const exactPack: any = { items: ['lawrune', 'airrune', 'waterrune'], counts: { lawrune: 3, airrune: 9, waterrune: 3 }, coins: 0, skills: { magic: 99 }, quests: {} };
 expect(accountWithoutReserve(exactPack, res).counts).toEqual({});
 // Extra travel runes (e.g. from applyTeleRuneAdds: +1 law, +5 air for Camelot Teleport) stay spendable.
 const withTravel: any = { items: ['lawrune', 'airrune', 'waterrune'], counts: { lawrune: 4, airrune: 14, waterrune: 3 }, coins: 0, skills: { magic: 99 }, quests: {} };
 expect(accountWithoutReserve(withTravel, res).counts).toEqual({ lawrune: 1, airrune: 5 });
 // Additive when both need and food hold the same rune ID (matching applyTeleRuneAdds).
 expect(stagingReserve(new Map([[563, 1], [556, 3]]), new Map([[563, 2], [556, 6], [385, 5]])).get(563)).toBe(3);
 expect(stagingReserve(new Map([[563, 1], [556, 3]]), new Map([[563, 2], [556, 6], [385, 5]])).get(556)).toBe(9);
});

test('spendableTeleBudget prevents bankForTele/withdraw double-count drops and strips reserved pack runes', async () => {
 const { spendableTeleBudget, applyTeleRuneAdds } = await import('../src/quest/sweep');
 const names = new Map([[563, 'lawrune'], [556, 'airrune'], [555, 'waterrune'], [554, 'firerune']]);
 const nameOf = (id: number) => names.get(id);
 // Troll Romance: 8 unreserved bank laws with 6 already committed to p.withdraw (need 6) leaves exactly 2 spendable laws.
 const acct: any = { items: ['coins'], counts: { coins: 5000 }, skills: { magic: 99 }, varps: {}, coins: 5000 };
 const bankForTele = [{ id: 563, count: 8 }, { id: 556, count: 50 }, { id: 555, count: 20 }, { id: 554, count: 20 }];
 const withdraw = [{ id: 563, count: 6 }, { id: 554, count: 6 }];
 const need = new Map([[563, 6], [554, 6]]);
 const food = new Map<number, number>();
 const budget = spendableTeleBudget(acct, bankForTele, withdraw, [], need, food, nameOf);
 expect(budget.acct.counts).toEqual({ coins: 5000 });
 expect(budget.bank).toEqual([{ id: 563, count: 2 }, { id: 556, count: 50 }, { id: 555, count: 20 }, { id: 554, count: 14 }]);
 // Planning within spendableTeleBudget (2 laws: Camelot + Falador) is guaranteed accepted by applyTeleRuneAdds.
 const wCopy = withdraw.map(r => ({ ...r }));
 const added = applyTeleRuneAdds([{ id: 563, count: 2 }, { id: 556, count: 8 }, { id: 555, count: 1 }], wCopy, [], bankForTele, need, food);
 expect(added).toEqual([{ id: 563, count: 2 }, { id: 556, count: 8 }, { id: 555, count: 1 }]);
 expect(wCopy.find(r => r.id === 563)?.count).toBe(8);
 // When bankForTele < planned withdraw (e.g. 3 < 6) and no pack excess exists, spendableTeleBudget exposes 0 laws.
 const tight = spendableTeleBudget(acct, [{ id: 563, count: 3 }], [{ id: 563, count: 6 }], [], need, food, nameOf);
 expect(tight.bank).toEqual([]);
 // Reserved pack runes are withheld from budget.acct, while excess pack runes stay spendable.
 const packAcct: any = { items: ['lawrune', 'airrune'], counts: { lawrune: 4, airrune: 9 }, skills: { magic: 99 }, varps: {}, coins: 0 };
 const packBudget = spendableTeleBudget(packAcct, [{ id: 563, count: 5 }], [], [{ id: 563, count: 4 }, { id: 556, count: 9 }], new Map([[563, 3]]), new Map([[556, 9]]), nameOf);
 expect(packBudget.acct.counts).toEqual({ lawrune: 1 });
 expect(packBudget.acct.items).toEqual(['lawrune']);
 expect(packBudget.bank).toEqual([{ id: 563, count: 5 }]);
});

test('planStageTeleportRunes plans multi-stop gather legs, deducts pack+bank per leg, and crosses 86..120 barrier hops', async () => {
 const { planStageTeleportRunes, STAGE_TELE_LEG_CHEB } = await import('../src/quest/sweep-travel');
 expect(STAGE_TELE_LEG_CHEB).toBe(85);
 const names = new Map([[563, 'lawrune'], [556, 'airrune'], [554, 'firerune'], [555, 'waterrune']]);
 const ids = new Map([...names.entries()].map(([id, n]) => [n, id]));
 const offWorld = { offThread: true } as any;
 const calls: { fromX: number; toX: number; laws: number }[] = [];
 const mockPlan = async (from: any, to: any, a: any) => {
  const laws = a.counts?.lawrune ?? 0;
  calls.push({ fromX: from.x, toX: to.x, laws });
  if (laws <= 0) return { cost: 400, legs: [] } as any;
  if (from.x === 2807 && to.x === 3077) {
   return { cost: 140, legs: [{ kind: 'travel', travel: { kind: 'spell', name: 'varrock', runes: [{ item: 'lawrune', count: 1 }, { item: 'airrune', count: 3 }, { item: 'firerune', count: 1 }] } }] } as any;
  }
  return { cost: 180, legs: [{ kind: 'travel', travel: { kind: 'spell', name: 'camelot', runes: [{ item: 'lawrune', count: 1 }, { item: 'airrune', count: 5 }] } }] } as any;
 };
 // Viking: Catherby -> Barbarian Village Beer -> Rellekka Onion -> Rellekka Start (trailing Onion <= 85 of dest collapses).
 const catherby = { x: 2807, z: 3441, level: 0 };
 const barbBeer = { x: 3077, z: 3439, level: 0 };
 const rellekkaOnion = { x: 2680, z: 3655, level: 0 };
 const rellekkaStart = { x: 2659, z: 3666, level: 0 };
 const acct: any = { items: ['lawrune'], counts: { lawrune: 1 }, skills: { magic: 99 }, varps: {}, coins: 0 };
 const bank = [{ id: 563, count: 1 }, { id: 556, count: 20 }, { id: 554, count: 10 }];
 const vikingRunes = await planStageTeleportRunes(offWorld, catherby, [barbBeer, rellekkaOnion], rellekkaStart, acct, bank, id => names.get(id), n => ids.get(n), 5000, mockPlan);
 expect(vikingRunes).toEqual([{ id: 563, count: 2 }, { id: 556, count: 8 }, { id: 554, count: 1 }]);
 expect(calls).toEqual([
  { fromX: 2807, toX: 3077, laws: 2 },
  { fromX: 3077, toX: 2659, laws: 1 },
 ]);
 // Early exit: with only 1 law total, leg 2 is skipped without calling the planner.
 calls.length = 0;
 const oneLaw = await planStageTeleportRunes(offWorld, catherby, [barbBeer, rellekkaOnion], rellekkaStart, { ...acct, items: [], counts: {} }, [{ id: 563, count: 1 }, { id: 556, count: 20 }, { id: 554, count: 10 }], id => names.get(id), n => ids.get(n), 5000, mockPlan);
 expect(oneLaw).toEqual([{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }]);
 expect(calls).toHaveLength(1);
 // Barrier crossing (cheb = 113 > 85): Falador -> Harry (2834,3445) splits instead of skipping at <= 120.
 calls.length = 0;
 const falador = { x: 2947, z: 3368, level: 0 };
 const harry = { x: 2834, z: 3445, level: 0 };
 const ardyDest = { x: 2574, z: 3331, level: 0 };
 const barrierRunes = await planStageTeleportRunes(offWorld, falador, [harry], ardyDest, { ...acct, items: [], counts: {} }, [{ id: 563, count: 2 }, { id: 556, count: 20 }], id => names.get(id), n => ids.get(n), 5000, mockPlan);
 expect(barrierRunes).toEqual([{ id: 563, count: 2 }, { id: 556, count: 10 }]);
 expect(calls).toEqual([
  { fromX: 2947, toX: 2834, laws: 2 },
  { fromX: 2834, toX: 2574, laws: 1 },
 ]);
});

test('collectStageStops mirrors buyFromShops (nextBuyIndex) and gatherItems (ranksByTour + tourCostToGo) order', async () => {
 const { collectStageStops } = await import('../src/quest/sweep');
 const catherby = { x: 2807, z: 3441, level: 0 };
 const rellekka = { x: 2659, z: 3666, level: 0 };
 const barbBeer = { x: 3077, z: 3439, level: 0 };
 const westArdyBeer = { x: 2521, z: 3379, level: 0 };
 const rellekkaOnion = { x: 2680, z: 3655, level: 0 };
 const lumbyOnion = { x: 3187, z: 3268, level: 0 };
 // Viking: spawn (ranksByTour=false) keeps first open-access tile (Barbarian Village), pick (ranksByTour=true) picks Rellekka Onion over Lumbridge Onion.
 const vikingStops = collectStageStops(
  catherby,
  rellekka,
  [],
  [{ id: 1917, count: 1, how: 'spawn' }, { id: 1957, count: 1, how: 'pick' }],
  [[barbBeer, westArdyBeer], [lumbyOnion, rellekkaOnion]],
  [],
  new Set(),
 );
 expect(vikingStops).toEqual([barbBeer, rellekkaOnion]);
 // Death Plateau: nextBuyIndex visits Blurberry -> Ardougne Baker -> Tostig (never Tostig before Blurberry, which staged 2 unused teleports).
 const ardyBank = { x: 2615, z: 3332, level: 0 };
 const denulth = { x: 2896, z: 3529, level: 0 };
 const baker = { x: 2654, z: 3311, level: 0 };
 const tostig = { x: 2906, z: 3537, level: 0 };
 const blurberry = { x: 2466, z: 3495, level: 0 };
 const deathStops = collectStageStops(
  ardyBank,
  denulth,
  [
   { id: 2309, count: 1, name: 'Bread', npcId: 571, npc: 'Baker', tile: baker },
   { id: 1905, count: 1, name: 'Asgarnian ale', npcId: 1079, npc: 'Tostig', tile: tostig },
   { id: 2028, count: 1, name: 'Blurberry special', npcId: 849, npc: 'Barman', tile: blurberry },
  ] as any,
  [],
  [],
  [],
  new Set(),
 );
 expect(deathStops).toEqual([blurberry, baker, tostig]);
});

test('canCastTrollheimTeleport enforces Eadgar completion, Magic 61, and unreserved Law/Fire runes or fire staff', async () => {
 const { canCastTrollheimTeleport } = await import('../src/quest/sweep-travel');
 const acct: any = { skills: { magic: 61 }, baseSkills: { magic: 61 }, varps: { eadgar_quest: 110 } };
 const reserve = new Map([[563, 6], [554, 6]]);
 // Only quest-reserved 6 Law + 6 Fire -> false (never touches quest reserve).
 expect(canCastTrollheimTeleport(acct, [{ id: 563, count: 6 }, { id: 554, count: 6 }], [], reserve)).toBe(false);
 // +2 spare Law + +2 spare Fire -> true.
 expect(canCastTrollheimTeleport(acct, [{ id: 563, count: 8 }, { id: 554, count: 8 }], [], reserve)).toBe(true);
 // Worn Staff of Fire (1387) covers the 2 Fire runes with +2 spare Law -> true.
 expect(canCastTrollheimTeleport(acct, [{ id: 563, count: 8 }, { id: 554, count: 6 }], [1387], reserve)).toBe(true);
 // Magic 60 -> false.
 expect(canCastTrollheimTeleport({ ...acct, skills: { magic: 60 }, baseSkills: { magic: 60 } }, [{ id: 563, count: 8 }, { id: 554, count: 8 }], [], reserve)).toBe(false);
 // Eadgar incomplete without eadgarComplete flag -> false; with eadgarComplete=true -> true.
 expect(canCastTrollheimTeleport({ ...acct, varps: { eadgar_quest: 0 } }, [{ id: 563, count: 8 }, { id: 554, count: 8 }], [], reserve, false)).toBe(false);
 expect(canCastTrollheimTeleport({ ...acct, varps: { eadgar_quest: 0 } }, [{ id: 563, count: 8 }, { id: 554, count: 8 }], [], reserve, true)).toBe(true);
});

test('canStageInMorytania enables Canifis Bank staging for Morytania chain quests once Priest in Peril is complete', async () => {
 const { CANIFIS_BANK, canStageInMorytania, isMorytaniaTile } = await import('../src/quest/sweep-travel');
 const drezelEnd = { worldX: 3440, worldZ: 9896, level: 0 };
 const grottoEnd = { worldX: 3442, worldZ: 9739, level: 1 };
 const morttonEnd = { worldX: 3488, worldZ: 3296, level: 0 };
 const canifisTavernEnd = { worldX: 3502, worldZ: 3477, level: 0 };
 const varrockBank = { worldX: 3254, worldZ: 3420, level: 0 };

 const druidStart = { x: 3440, z: 9894, level: 0 };
 const morttonStart = { x: 3481, z: 3278, level: 0 };
 const routequestStart = { x: 3500, z: 3477, level: 0 };
 const hauntedStart = { x: 3443, z: 3257, level: 0 };
 const fenkStart = { x: 3549, z: 3534, level: 0 };
 const roaldStart = { x: 3216, z: 3472, level: 0 };

 expect(isMorytaniaTile(CANIFIS_BANK)).toBe(true);
 expect(isMorytaniaTile(druidStart)).toBe(true);
 expect(isMorytaniaTile(morttonStart)).toBe(true);
 expect(isMorytaniaTile(routequestStart)).toBe(true);
 expect(isMorytaniaTile(hauntedStart)).toBe(true);
 expect(isMorytaniaTile(fenkStart)).toBe(true);
 expect(isMorytaniaTile(roaldStart)).toBe(false);
 expect(isMorytaniaTile({ x: 3405, z: 3506, level: 0 })).toBe(false);

 // All 5 Morytania chain transitions stay inside Morytania when Priest in Peril is complete.
 expect(canStageInMorytania(drezelEnd, druidStart, true)).toBe(true);
 expect(canStageInMorytania(grottoEnd, morttonStart, true)).toBe(true);
 expect(canStageInMorytania(morttonEnd, routequestStart, true)).toBe(true);
 expect(canStageInMorytania(canifisTavernEnd, hauntedStart, true)).toBe(true);
 expect(canStageInMorytania(canifisTavernEnd, fenkStart, true)).toBe(true);

 // Never stages at Canifis Bank before Priest in Peril is complete, from mainland, or for mainland quests.
 expect(canStageInMorytania(drezelEnd, druidStart, false)).toBe(false);
 expect(canStageInMorytania(varrockBank, druidStart, true)).toBe(false);
 expect(canStageInMorytania(canifisTavernEnd, roaldStart, true)).toBe(false);
 expect(canStageInMorytania(null, druidStart, true)).toBe(false);
});

test('paterdomusCellarEastGates skips both cellar gates when standing in Drezel east chamber (x > 3431)', async () => {
 const { paterdomusCellarEastGates } = await import('../src/quest/sweep-travel');
 // Drezel at (3440, 9896) has z >= 9895 AND x > 3431 -> already past both Gate 1 (3405,9895) and Gate 2 (3431,9897).
 expect(paterdomusCellarEastGates({ worldX: 3440, worldZ: 9896 })).toEqual({ gate1: false, gate2: false });
 // East trapdoor landing at (3440, 9887) is also in Drezel's east chamber.
 expect(paterdomusCellarEastGates({ worldX: 3440, worldZ: 9887 })).toEqual({ gate1: false, gate2: false });
 // North trapdoor landing at (3405, 9906) must pass both Gate 1 and Gate 2.
 expect(paterdomusCellarEastGates({ worldX: 3405, worldZ: 9906 })).toEqual({ gate1: true, gate2: true });
 // South-west corridor (3415, 9890) is past Gate 1 but still west of Gate 2.
 expect(paterdomusCellarEastGates({ worldX: 3415, worldZ: 9890 })).toEqual({ gate1: false, gate2: true });
});

test('tourLegCost + nextBuyIndex + collectStageStops route Death Plateau via Baker -> Barman -> Sindarpos Glider -> Tostig once Grand Tree is complete', async () => {
 const { tourLegCost, nextBuyIndex } = await import('../src/quest/sweep-plan');
 const { collectStageStops } = await import('../src/quest/sweep');
 const { barmanGateEntry } = await import('../src/quest/sweep-travel');

 const ardyBank = { x: 2615, z: 3332, level: 0 };
 const baker = { x: 2654, z: 3311, level: 0 };
 const barman = { x: 2482, z: 3487, level: 1 };
 const westBar = { x: 2417, z: 3498, level: 1 };
 const tostig = { x: 2906, z: 3537, level: 0 };
 const denulth = { x: 2896, z: 3529, level: 0 };

 // Overland Barman -> Tostig pays White Wolf Mountain penalty (424 + 190 = 614); with Grand Tree glider it flies to Sindarpos (60 + 56 = 116).
 expect(tourLegCost(barman, tostig, false)).toBe(614);
 expect(tourLegCost(barman, tostig, true)).toBe(116);
 // Non-glider short hops inside Kandarin stay overland (no false glider shortcut to Ardougne Baker).
 expect(tourLegCost(barman, baker, true)).toBe(176);

 // Before Grand Tree: Barman first (index 2). After Grand Tree: Baker first (index 0) -> Barman -> Sindarpos Glider -> Tostig.
 expect(nextBuyIndex(ardyBank, [baker, tostig, barman], denulth, false)).toBe(2);
 expect(nextBuyIndex(ardyBank, [baker, tostig, barman], denulth, true)).toBe(0);

 // collectStageStops with gliderUnlocked omits local Baker (cheb 39 <= 40) and stages Barman -> Tostig in execution order.
 const stopsGlider = collectStageStops(
  ardyBank,
  denulth,
  [
   { id: 2309, count: 1, name: 'Bread', npcId: 571, npc: 'Baker', tile: baker },
   { id: 1905, count: 1, name: 'Asgarnian ale', npcId: 1079, npc: 'Tostig', tile: tostig },
   { id: 2028, count: 1, name: 'Blurberry special', npcId: 849, npc: 'Barman', tile: barman },
  ] as any,
  [],
  [],
  [],
  new Set(),
  { gliderUnlocked: true },
 );
 expect(stopsGlider).toEqual([{ ...barman, level: 0 }, tostig]);

 // barmanGateEntry yields to Khazard Spirit Tree routing for Grand Tree Barman once Tree Gnome Village is complete,
 // while keeping the overland Stronghold gate before Spirit Tree unlock and for the western bar.
 expect(barmanGateEntry(baker, barman, false)).toBe(true);
 expect(barmanGateEntry(baker, barman, true)).toBe(false);
 expect(barmanGateEntry(baker, westBar, true)).toBe(true);
});

test('nearestBanks from Karamja prices ferry exits (Ardougne South Bank from TBWT, Draynor from Musa Point) instead of ocean straight-line Yanille', async () => {
 const { nearestBanks } = await import('../src/quest/sweep-plan');

 // Tai Bwo Wannai (Timfraku, 2781,3087) -> Brimhaven ferry -> Ardougne Port (2683,3271) -> Ardougne South Bank (2655,3283), NOT Yanille (2613,3092).
 expect((nearestBanks({ x: 2781, z: 3087, level: 0 })[0] as { site?: string })?.site).toBe('bank:ardougne-south-bank:0');
 // With law runes a teleport lands beside a bank: the first stop after the bank decides (route chain 51624599750 seed 8
 // took Falador at Al Kharid on the way to Shantay Pass).
 const { loadTravel } = await import('../../core/src/travel');
 const held = { lawrune: 2, airrune: 9, waterrune: 9 };
 const actor = { skills: { magic: 99 }, varps: { elenaquest: 30 }, items: Object.keys(held), counts: held, coins: 0 };
 const first = (at: { x: number; z: number; level: number }, onward?: { x: number; z: number; level: number }) => (nearestBanks(at, actor, loadTravel(), onward)[0] as { site?: string })?.site;
 const alKharid = { x: 3302, z: 3161, level: 0 }, wannai = { x: 2781, z: 3087, level: 0 };
 expect(first(alKharid)).toMatch(/^bank:falador-/);
 expect(first(alKharid, { x: 3304, z: 3123, level: 0 })).toMatch(/^bank:al-kharid-/);
 // The bank stop packs the runes of the next cast, so a bank nearer to the next stop on foot only does not win.
 expect(first(wannai, { x: 2566, z: 3271, level: 0 })).toBe(first(wannai));
 expect(first(wannai, { x: 2566, z: 9680, level: 0 })).toBe(first(wannai));
 // Brimhaven (2772,3234) -> Ardougne South Bank.
 expect((nearestBanks({ x: 2772, z: 3234, level: 0 })[0] as { site?: string })?.site).toBe('bank:ardougne-south-bank:0');
 // Musa Point (2925,3143) -> Port Sarim ferry (3029,3217) -> Draynor Bank (3092,3243).
 expect((nearestBanks({ x: 2925, z: 3143, level: 0 })[0] as { site?: string })?.site).toBe('bank:draynor-bank:0');
});

test('withExitRunes stages optional Camelot exit runes (+1 Law, +5 Air) for Troll Romance at Magic >= 45 without making them required', async () => {
 const { QUEST_EXIT_RUNES, withExitRunes, mealPlan } = await import('../src/quest/sweep-plan');
 const { reservedUpcomingExitLaws, stagingReserve } = await import('../src/quest/sweep');
 const { approachRunes } = await import('../src/quest/sweep-plan');
 const { canCastTrollheimTeleport } = await import('../src/quest/sweep-travel');

 expect(QUEST_EXIT_RUNES.trolllove).toEqual({ magic: 45, items: [{ id: 563, count: 1 }, { id: 556, count: 5 }] });
 expect(reservedUpcomingExitLaws(['trolllove'], 44)).toBe(0);
 expect(reservedUpcomingExitLaws(['trolllove'], 45)).toBe(1);

 const base = new Map([[563, 6], [554, 6]]);
 const food = new Map([[385, 14]]);
 const high = withExitRunes(base, food, 'trolllove', 45);
 // Base Trollheim Laws remain 6 (never blocks low-Law accounts); optional food adds +1 Law and +5 Air.
 expect(high.base.get(563)).toBe(6);
 expect(high.base.has(556)).toBe(false);
 expect(high.food.get(563)).toBe(1);
 expect(high.food.get(556)).toBe(5);
 // mealPlan withdraws the extra 1 Law (on top of base 6) + 5 Air when banked, and 0 when bank is empty.
 const withBank = mealPlan(high.food, [], [{ id: 563, count: 20 }, { id: 556, count: 50 }], [{ id: 563, count: 6 }], high.base);
 expect(withBank).toContainEqual({ id: 563, count: 1 });
 expect(withBank).toContainEqual({ id: 556, count: 5 });
 const dryBank = mealPlan(high.food, [], [{ id: 563, count: 6 }], [{ id: 563, count: 6 }], high.base);
 expect(dryBank.some((i) => i.id === 563 || i.id === 556)).toBe(false);

 // From Magic 61 the staging also carries one Trollheim cast to the start (reachStart), beside the quest's own three.
 expect(approachRunes('trolllove', 60)).toEqual([]);
 expect(approachRunes('eadgar', 99)).toEqual([]);
 const cast = withExitRunes(base, food, 'trolllove', 61);
 expect(cast.base.get(563)).toBe(6);
 expect([cast.food.get(563), cast.food.get(554)]).toEqual([3, 2]);
 const reserve = stagingReserve(cast.base, cast.food);
 for (const i of approachRunes('trolllove', 61)) reserve.set(i.id, reserve.get(i.id)! - i.count);
 const acct = { skills: { magic: 74 }, varps: { eadgar_quest: 110 } } as any;
 expect(canCastTrollheimTeleport(acct, [{ id: 563, count: 9 }, { id: 554, count: 8 }], [], reserve)).toBe(true);
 // A bank short of laws keeps the quest's own casts and walks to the start.
 expect(canCastTrollheimTeleport(acct, [{ id: 563, count: 8 }, { id: 554, count: 8 }], [], reserve)).toBe(false);

 // Below Magic 45: no exit runes staged.
 const low = withExitRunes(base, food, 'trolllove', 44);
 expect(low.food.has(563)).toBe(false);
 expect(low.food.has(556)).toBe(false);
});

test('resolveHorrorCastRunes avoids unowned Blood rune Yanille detour on practice while keeping owned Bloods', async () => {
 const { resolveHorrorCastRunes } = await import('../src/quest/sweep');
 // Practice with 0 Blood runes owned + 24 reserved Family Crest Deaths -> switches to Chaos 562:50 (Betty/Aubury).
 const unownedPractice = resolveHorrorCastRunes(
  new Map([[565, 40], [556, 200]]),
  [{ id: 560, count: 24 }],
  91,
  { liveServer: false, reserveDeaths: 25, coins: 20000 },
 );
 expect(Object.fromEntries(unownedPractice)).toEqual({ 556: 200, 562: 50, 554: 120, 555: 100, 557: 100 });
 // Practice with 40 Blood runes owned (standalone quest_horror preset) -> keeps Blood 565:40.
 const ownedPractice = resolveHorrorCastRunes(
  new Map([[565, 40], [556, 200]]),
  [{ id: 565, count: 40 }],
  91,
  { liveServer: false, reserveDeaths: 25, coins: 20000 },
 );
 expect(Object.fromEntries(ownedPractice)).toEqual({ 556: 200, 565: 40 });
});

test('shop-backed elemental teleport runes, Aubury Varrock-tele retarget, and shop reserve relaxation', async () => {
 const {
  spendableTeleBudget,
  shopBackedTeleBudget,
  applyShopBackedTeleAdds,
  trimShopTeleAdds,
  reserveForShopBuys,
  retargetVarrockTeleShop,
 } = await import('../src/quest/sweep');
 const names = new Map([[563, 'lawrune'], [556, 'airrune'], [555, 'waterrune'], [557, 'earthrune'], [554, 'firerune']]);
 const nameOf = (id: number) => names.get(id);
 const falador = { x: 2945, z: 3368, level: 0 };
 const betty = { npc: 'Betty', npcId: 583, tile: { x: 3012, z: 3259, level: 0 }, title: 'betty', stock: 2000, short: false };
 const aubury = { npc: 'Aubury', npcId: 553, tile: { x: 3253, z: 3402, level: 0 }, title: 'aubury', stock: 2000, short: false };

 // 1. retargetVarrockTeleShop switches Betty -> Aubury with >=2 Laws, Fire, >=3 pre-shop Air, and equal stock chance.
 const buys = [
  { id: 556, count: 103, atLeast: 93, npc: betty.npc, npcId: betty.npcId, tile: betty.tile, alts: [{ npc: aubury.npc, npcId: aubury.npcId, tile: aubury.tile }] },
  { id: 562, count: 50, atLeast: 45, npc: betty.npc, npcId: betty.npcId, tile: betty.tile, alts: [{ npc: aubury.npc, npcId: aubury.npcId, tile: aubury.tile }] },
 ];
 expect(retargetVarrockTeleShop(buys, falador, {
  magicLevel: 91,
  spendableLaws: 1, // < 2 Laws -> keeps Betty
  hasFire: true,
  preShopAir: 97,
  freeCoins: 10000,
  rankedSellers: () => [betty, aubury],
  stockChance: () => 1,
 })).toBe(false);
 expect(buys[0]!.npc).toBe('Betty');

 // Aubury camped/short -> keeps Betty.
 expect(retargetVarrockTeleShop(buys, falador, {
  magicLevel: 91,
  spendableLaws: 23,
  hasFire: true,
  preShopAir: 97,
  freeCoins: 10000,
  rankedSellers: () => [betty, { ...aubury, short: true }],
  stockChance: () => 1,
 })).toBe(false);
 expect(buys[0]!.npc).toBe('Betty');

 // >=2 Laws + healthy Aubury -> retargets to Aubury, preserving Betty as first alt fallback.
 expect(retargetVarrockTeleShop(buys, falador, {
  magicLevel: 91,
  spendableLaws: 23,
  hasFire: true,
  preShopAir: 97,
  freeCoins: 10000,
  rankedSellers: () => [betty, aubury],
  stockChance: () => 1,
 })).toBe(true);
 expect(buys.every((b) => b.npc === 'Aubury')).toBe(true);
 expect(buys[0]!.alts?.[0]?.npc).toBe('Betty');

 // 2. shopBackedTeleBudget exposes 10 Air runes when bankAfter Air === 0 but shop buys Air and pre-shop Air >= 5.
 const acct: any = { items: [], counts: {}, skills: { magic: 91 }, varps: {}, coins: 0 };
 const bankForTele = [{ id: 563, count: 23 }, { id: 556, count: 97 }, { id: 554, count: 70 }];
 const coinBank = [{ id: 995, count: 25000 }];
 const withdraw = [{ id: 556, count: 97 }, { id: 554, count: 1 }, { id: 995, count: 5000 }];
 const need = new Map([[556, 200], [554, 1]]);
 const food = new Map<number, number>();
 const baseBudget = spendableTeleBudget(acct, bankForTele, withdraw, [], need, food, nameOf);
 expect(baseBudget.bank.find((r) => r.id === 556)).toBeUndefined();
 const augBudget = shopBackedTeleBudget(baseBudget, buys, [], withdraw, nameOf);
 expect(augBudget.bank.find((r) => r.id === 556)?.count).toBe(10);

 // 3. applyShopBackedTeleAdds withdraws 2 Law + 1 Fire from bank, tops up Air buy +8 (103->111, atLeast 93->101) & +224 gp.
 const applied = applyShopBackedTeleAdds(
  [{ id: 563, count: 2 }, { id: 556, count: 8 }, { id: 554, count: 1 }],
  withdraw,
  buys,
  [],
  bankForTele,
  need,
  food,
  coinBank,
  () => 28,
 );
 expect(applied.bankAdds).toEqual([{ id: 563, count: 2 }, { id: 554, count: 1 }]);
 expect(applied.shopAdds).toEqual([{ id: 556, count: 8 }]);
 expect(applied.extraCoins).toBe(224);
 expect(buys[0]!.count).toBe(111);
 expect(buys[0]!.atLeast).toBe(101);
 expect(withdraw.find((w) => w.id === 995)?.count).toBe(5224);

 // 4. reserveForShopBuys relaxes Air reserve from 200 -> 89 so 97 carried Airs expose 8 spendable Airs for Varrock Tele.
 const relaxed = reserveForShopBuys(need, buys, applied.shopAdds);
 expect(relaxed.get(556)).toBe(89);
 expect(relaxed.get(554)).toBe(1);
 // Once elemental rune buys complete, remaining fallback hops keep the full reserve (e.g. Chaos buy at Magic Guild).
 const earthNeed = new Map([[557, 100], [556, 200], [555, 85]]);
 const earthAdds = [{ id: 557, count: 1 }, { id: 556, count: 8 }, { id: 555, count: 1 }];
 const chaosBuy = { id: 562, count: 50 };
 const afterElementals = reserveForShopBuys(earthNeed, [chaosBuy], earthAdds);
 expect(afterElementals.get(557)).toBe(100);
 expect(afterElementals.get(556)).toBe(200);
 expect(afterElementals.get(555)).toBe(85);
 const sweepTravelSrc = readFileSync(resolve(import.meta.dir, '../src/quest/sweep-travel.ts'), 'utf8');
 expect(sweepTravelSrc).toContain('enterMagicGuild(s, world, guild.door, undefined, hopReserve)');
 // No-op when shopAdds is empty.
 expect(reserveForShopBuys(need, buys, [])).toBe(need);

 // 5. trimShopTeleAdds cleanly reverts buys + extra coins on capacity trim.
 trimShopTeleAdds(buys, withdraw, applied.shopAdds, applied.extraCoins);
 expect(buys[0]!.count).toBe(103);
 expect(buys[0]!.atLeast).toBe(93);
 expect(withdraw.find((w) => w.id === 995)?.count).toBe(5000);
});

test('Dragon Slayer buys the ship before the Duke only from the maze door, or with no teleport', async () => {
    const { dragonShipFirst } = await import('../src/quest/sweep-plan');
    const outside = { x: 2941, z: 3248 };
    expect(dragonShipFirst(outside, true, true)).toBe(true);
    // The cellar has one way out besides the teleport, and it needs Melzar's key.
    expect(dragonShipFirst({ x: 2935, z: 9656 }, true, true)).toBe(false);
    expect(dragonShipFirst({ x: 3191, z: 3362 }, true, true)).toBe(false);
    expect(dragonShipFirst(null, true, true)).toBe(false);
    expect(dragonShipFirst({ x: 3191, z: 3362 }, true, false)).toBe(true);
    expect(dragonShipFirst(outside, false, true)).toBe(false);
});

test('a login on Crandor or in the lair goes on to Elvarg and does not sail again', async () => {
    const { elvargEntryShort, onCrandor } = await import('../src/quest/sweep-plan');
    // The crash, and three tiles of the way round the north to the hole.
    for (const [x, z] of [[2851, 3235], [2831, 3303], [2846, 3296], [2820, 3292]] as const) expect(onCrandor({ x, z })).toBe(true);
    // The west, east, south and north edge.
    for (const [x, z] of [[2814, 3269], [2864, 3290], [2825, 3232], [2851, 3310]] as const) expect(onCrandor({ x, z })).toBe(true);
    // Lumbridge after a death, Karamja with its north coast, the lair and the ship at Port Sarim.
    for (const [x, z] of [[3222, 3218], [2856, 3167], [2850, 3206], [2849, 9638], [3047, 9640]] as const) expect(onCrandor({ x, z })).toBe(false);
    expect(elvargEntryShort({ inLair: true, effective: 248, prayer: 0 })).toBe(false);
    expect(elvargEntryShort({ inLair: true, effective: 119, prayer: 40 })).toBe(true);
    expect(elvargEntryShort({ inLair: false, effective: 248, prayer: 0 })).toBe(true);
    expect(elvargEntryShort({ inLair: false, effective: 209, prayer: 40 })).toBe(true);
    expect(elvargEntryShort({ inLair: false, effective: 210, prayer: 1 })).toBe(false);
});

test('a start tile behind a shut door asks for a walk in; an open way, a far tile and an unknown scene do not', () => {
    const start = { x: 2715, z: 3481, level: 0 }, outside = { x: 2714, z: 3483, level: 0 };
    expect(startBehindDoor(() => false, outside, start)).toBe(true);
    expect(startBehindDoor(() => true, outside, start)).toBe(false);
    expect(startBehindDoor(() => null, outside, start)).toBe(false);
    expect(startBehindDoor(null, outside, start)).toBe(false);
    expect(startBehindDoor(() => false, start, start)).toBe(false);
    expect(startBehindDoor(() => false, { ...outside, z: 3490 }, start)).toBe(false);
    expect(startBehindDoor(() => false, { ...outside, level: 1 }, start)).toBe(false);
});

test('the Tourist Trap takes its feathers from the bank and from Shantay, not from chickens', async () => {
    const { questGatherPlan, rollKit, rollQuestPack, rollShopBuys } = await import('../src/quest/sweep-plan');
    const level = (skill: string) => (skill === 'Fletching' ? 13 : 99);
    const pack = rollQuestPack('desertrescue', new Map([[314, 40], [2349, 3]]), level);
    const at = { x: 3092, z: 3245, level: 0 };
    // Live WeeHaggis: 36 of 50 feathers in the bank, so a kill gather went to the Lumbridge pen for 14.
    const kills = (need: ReadonlyMap<number, number>, owned: number) =>
        questGatherPlan('desertrescue', [{ id: 314, count: need.get(314)! - owned }].filter((i) => i.count > 0), at, () => Infinity, undefined, 99).gathers;
    expect(kills(pack, 36).map((g) => [g.id, g.how, g.count])).toEqual([[314, 'kill', 14]]);

    const stocked = () => true, need = rollKit('desertrescue', pack, () => 36, level, stocked);
    expect(need.get(314)).toBe(36);
    expect(need.get(2349)).toBe(3);
    expect(kills(need, 36)).toEqual([]);
    const buy = (over: Partial<Parameters<typeof rollShopBuys>[0]> = {}) => rollShopBuys({ quest: 'desertrescue', need, coins: 2000, level, stocked, ...over });
    const { buys, extraCoins } = buy();
    // An empty shelf must not fail the sweep.
    expect(buys.map((b) => [b.id, b.npc, b.atLeast])).toEqual([[314, 'Shantay', 0]]);
    expect(36 + buys[0]!.count).toBeGreaterThanOrEqual(80);
    expect(extraCoins).toBeLessThan(500);

    // Al Shabim asks for the feathers of one try, so none owned still leaves ten to find before the quest.
    expect(rollKit('desertrescue', pack, () => 0, level, stocked).get(314)).toBe(10);
    expect(rollKit('desertrescue', pack, () => 5000, level, stocked).get(314)).toBe(36 + buys[0]!.count);
    // A shelf known to be empty keeps the pack of rollQuestPack. No coins, another quest and a spent item buy nothing.
    const empty = () => false;
    expect(rollKit('desertrescue', pack, () => 36, level, empty)).toBe(pack);
    expect(buy({ stocked: empty }).buys).toEqual([]);
    expect(buy({ coins: 20 }).buys).toEqual([]);
    expect(buy({ quest: 'tree' }).buys).toEqual([]);
    expect(buy({ need: new Map([[2349, 3]]) }).buys).toEqual([]);
});

test('a run inside the fishing contest without its kit leaves by the gate and calls it quits', async () => {
    const { leaveFishingContest } = await import('../src/quest/sweep');
    let player = { worldX: 2638, worldZ: 3446, level: 0 }, tick = 0, asked = false;
    const sent: any[] = [], clicked: string[] = [];
    const s: any = {
        tick: () => tick,
        waitTicks: async (n: number) => { tick += n; },
        onTick: (cb: () => void) => { const t = setInterval(() => { tick++; cb(); }, 1); return () => clearInterval(t); },
        direct: async (a: any) => { sent.push(a); asked = true; return { success: true }; },
        sdk: {
            getState: () => ({ player, tick }),
            getDialog: () => (asked ? { isOpen: true, isWaiting: false, options: [{ text: "Yes I'll compete again another day." }, { text: "Actually I'll go back and catch some more." }] } : { isOpen: false }),
            sendClickDialog: async () => undefined,
            clickDialogByText: async (re: RegExp) => { clicked.push(String(re)); asked = false; player = { worldX: 2643, worldZ: 3442, level: 0 }; },
        },
    };
    const approach = async (to: { x: number; z: number; level: number }) => { player = { worldX: to.x, worldZ: to.z, level: to.level }; return { ok: true }; };
    expect(await leaveFishingContest(s, approach)).toEqual({ ok: true, moved: true });
    expect(sent).toEqual([{ type: 'interactLoc', x: 2642, z: 3442, locId: 47, optionIndex: 1, reason: 'SDK' }]);
    expect(clicked).toEqual(['/compete again another day/i']);
    expect(await leaveFishingContest(s, approach)).toEqual({ ok: true, moved: false });
});

test('the exit from the fishing contest closes the last chat page, because an open page blocks the journal read', async () => {
    const { leaveFishingContest } = await import('../src/quest/sweep');
    let player = { worldX: 2642, worldZ: 3442, level: 0 }, tick = 0, open = false;
    const s: any = {
        tick: () => tick,
        waitTicks: async (n: number) => { tick += n; },
        onTick: (cb: () => void) => { const t = setInterval(() => { tick++; cb(); }, 1); return () => clearInterval(t); },
        direct: async () => { open = true; player = { worldX: 2643, worldZ: 3442, level: 0 }; return { success: true }; },
        sdk: {
            getState: () => ({ player, tick }),
            getDialog: () => ({ isOpen: open, isWaiting: false, options: [] }),
            sendClickDialog: async () => { open = false; },
            clickDialogByText: async () => undefined,
        },
    };
    expect(await leaveFishingContest(s, async () => ({ ok: true }))).toEqual({ ok: true, moved: true });
    expect(open).toBe(false);
});

test('a run can take spare meals of the kind that the quest already takes', async () => {
 const {withSpareMeals,presetFor} = await import('../src/quest/sweep-plan'), {needs} = await import('../src/quest/sweep-needs');
 const trap=needs(presetFor('desertrescue'),true,'desertrescue');
 expect(trap.get(385)).toBe(6);
 expect(withSpareMeals(trap,0)).toEqual(trap);
 expect(withSpareMeals(trap,3)).toEqual(new Map([...trap,[385,9]]));
 expect(withSpareMeals(new Map([[563,2]]),3)).toEqual(new Map([[563,2]]));
});
