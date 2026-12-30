import {readFileSync} from 'node:fs';
import {expect,test,spyOn} from 'bun:test';
import * as owner from '../../core/src/bot';
import * as walking from '../../core/src/walk';
import {setEquipmentObserved} from '../../core/src/container-observation';
import * as hetty from '../../../scripts/generated/quest-hetty';
import {cookEndsAtKitchen,cookJobRuntime,hettyDrinkChecks,hettyJobChecks,cookJobChecks,leaveMorytaniaFirst,parseCookJobArgs,pickCookPenSheep,questEntryHitpoints,runQuestCookJob,runQuestHettyJob,walkPlanned,type CookJobSnapshot} from '../src/quest/cook-job';

const snapshot=(overrides:Partial<CookJobSnapshot>={}):CookJobSnapshot=>({
 account:'helper1',position:{x:3092,z:3242,level:0},hp:49,lifeId:0,respawns:0,
 quest:'not started',qp:0,cookingXp:0,equipment:[],bankGeneration:1,
 pack:[{id:1925,count:1},{id:1931,count:1},{id:379,count:3}],bank:[{id:995,count:123}],...overrides,
});
const before=snapshot(),after=snapshot({quest:'complete',qp:1,cookingXp:300,
 pack:[],bank:[{id:995,count:123},{id:379,count:3}],bankGeneration:5});

test('Hetty keeps its engaged rat when nearest order changes and waits for carried tail after death',async()=>{
 let tick=0,colour=0xf8f800,pickup=false;
 const counts=new Map([[1957,1],[221,1],[2146,1],[300,0]]),attacks:number[]=[];
 const rat={name:'Rat',index:7,hp:2,distance:1},other={name:'Rat',index:8,hp:null,distance:2};
 const state:any={inventory:[],player:{worldX:2957,worldZ:3204,level:0,hp:10,combat:{inCombat:false,targetType:'none',targetIndex:-1}},nearbyNpcs:[rat,other],groundItems:[]};
 const q:any={st:()=>state,pos:()=>state.player,cnt:(id:number)=>counts.get(id)??0,has:(id:number)=>(counts.get(id)??0)>0,
  s:{client:{ingame:true,ifType:()=>({colour})},tick:()=>tick,sdk:{getSkillXp:()=>0},direct:async(action:any)=>{
   if(action.type==='interactNpc'){
    attacks.push(action.npcIndex);
    // Every attack, the first and the repeats at the cast rate, goes to the engaged rat: a nearer second rat never takes the fight.
    expect(attacks.every(a=>a===7)).toBe(true);
    state.player.combat={inCombat:true,targetType:'npc',targetIndex:7};
   }else if(action.type==='pickupItem'){expect(tick).toBeGreaterThanOrEqual(10);pickup=true;}
   return {success:true};
  }},
  npc:()=>state.nearbyNpcs[0],guard:async()=>{},openDoor:async()=>{},dash:async()=>{},milestone:()=>{},
  attackNpc:async(n:any)=>q.s.direct({type:'interactNpc',npcIndex:n.index,optionIndex:2,reason:'SDK'}),
  waitTicks:async()=>{
   tick++;
   if(tick===2){rat.hp=1;other.distance=0;state.nearbyNpcs=[other,rat];}
   if(tick===8)rat.hp=0;
   if(tick===10){state.nearbyNpcs=[other];state.player.combat={inCombat:true,targetType:'none',targetIndex:-1};state.groundItems=[{id:300,x:2958,z:3203}];}
   if(pickup&&tick>=12){counts.set(300,1);state.groundItems=[];}
   if(tick>120)throw Error('rat deadline');
  },
  waitUntil:async(pred:()=>boolean)=>pred(),fail:async(why:string)=>{throw Error(why);},
  talk:async()=>{expect(counts.get(300)).toBe(1);for(const id of counts.keys())counts.set(id,0);},
  step:async()=>{colour=0x00f800;},converse:async()=>true,dialogOpen:()=>false,
 };
 const log=spyOn(console,'log').mockImplementation(()=>{});
 try{expect((await hetty.executeHetty(q)).ok).toBe(true);expect(attacks[0]).toBe(7);expect(attacks.every(a=>a===7)).toBe(true);expect(pickup).toBe(true);}
 finally{log.mockRestore();}
});

test('Hetty rat observer separates nearest selection, own combat, death and actual tail credit without actions',()=>{
 const combat={inCombat:true,targetType:'npc',targetIndex:7,lastDamageTick:10};
 const rat={id:47,name:'Rat',index:7,x:2958,z:3203,tileX:2958,tileZ:3203,distance:1,hp:1,maxHp:2,inCombat:true,targetIndex:32769,lastCombatTick:10,animId:1};
 const state:any={player:{worldX:2958,worldZ:3204,level:0,hp:10,animId:422,combat},
  nearbyNpcs:[{...rat,index:8,distance:0,hp:null,inCombat:false},rat],groundItems:[],gameMessages:[{type:0,text:"I'm already under attack!"}]};
 let tail=0,tick=10;
 const direct=()=>{throw Error('observer cannot act');};
 const q:any={st:()=>state,cnt:()=>tail,s:{tick:()=>tick,direct,client:{ingame:true,ifType:()=>({colour:0xf8f800})},
  bankObservation:()=>({items:[]}),sdk:{getSkillXp:(k:string)=>k==='Attack'?100:32}}};
 const rows:string[]=[];
 const log=spyOn(console,'log').mockImplementation(line=>{rows.push(String(line));});
 try{
  const attack=hetty.observeHettyRat(q,'attack',8);
  expect(attack).toMatchObject({selectedIndex:8,quest:'started',player:{rootTargetIndex:null,combat},carriedTail:0,bankTail:0,xp:{Attack:100}});
  expect(attack.rats.map((n:any)=>n.index)).toEqual([8,7]);
  state.nearbyNpcs[1].hp=0;tick++;
  expect(hetty.observeHettyRat(q,'tick').rats[1].hp).toBe(0);
  expect(attack.rats[1].hp).toBe(1);
  state.nearbyNpcs=[];state.groundItems=[{id:300,x:2958,z:3203,count:1}];tick++;
  const pickup=hetty.observeHettyRat(q,'pickup-reply',null,{success:true});
  expect(pickup).toMatchObject({rats:[],tails:[{id:300,x:2958,z:3203,count:1}],carriedTail:0,reply:{success:true}});
  tail=1;state.groundItems=[];tick++;
  expect(hetty.observeHettyRat(q,'exit')).toMatchObject({carriedTail:1,tails:[],tick:13});
  expect(rows).toHaveLength(4);
  expect(rows.every(row=>row.startsWith('HETTY_RAT_OBSERVATION '))).toBe(true);
  expect(JSON.parse(rows[0]!.slice('HETTY_RAT_OBSERVATION '.length)).rats[1].hp).toBe(1);
 }finally{log.mockRestore();}
});

test('live CLI takes an account and a bounded CAP, with no privileged save argument',()=>{
 expect(parseCookJobArgs(['Iron_Test'],'2400')).toEqual({name:'Iron_Test',cap:2400});
 expect(parseCookJobArgs(['Iron_Test','hetty'],'6000').name).toBe('Iron_Test');
 expect(parseCookJobArgs(['helper1'],'2400')).toEqual({name:'helper1',cap:2400});
 for(const args of [[],['helper1','--save=private.sav'],['bad-name']])expect(()=>parseCookJobArgs(args,'2400')).toThrow();
 for(const cap of ['0','NaN','1.5'])expect(()=>parseCookJobArgs(['helper1'],cap)).toThrow();
});
test('Hetty is an optional bounded quest argument; Cook retains its one-account shape',()=>{
 expect(parseCookJobArgs(['helper1','hetty'],'6000')).toEqual({name:'helper1',cap:6000,quest:'hetty'});
 expect(()=>parseCookJobArgs(['helper1','hetty'],'6001')).toThrow();
 expect(()=>parseCookJobArgs(['helper1','goblin'],'6000')).toThrow();
});
test('observed completion needs credit, reward, health, exact kit costs and retained food/assets',()=>{
 expect(Object.values(cookJobChecks(before,after)).every(Boolean)).toBe(true);
 for(const change of [
  {quest:'started' as const},{qp:0},{cookingXp:0},{hp:0},{lifeId:1},
  {bankGeneration:1},{account:'other1'},{equipment:[{id:1351,count:1,slot:0}]},
  {bank:[{id:995,count:123},{id:379,count:2}]},
  {bank:[{id:995,count:124},{id:379,count:3}]},
  {pack:[{id:1925,count:1}]},
 ])expect(Object.values(cookJobChecks(before,snapshot({...after,...change}))).every(Boolean)).toBe(false);
 expect(cookJobChecks(snapshot({quest:'complete'}),after).entry).toBe(false);
});
test('a route onion is one gained item; without the gain list it breaks retained assets',()=>{
 const withOnion=snapshot({...after,pack:[...after.pack,{id:1957,count:1}]});
 expect(Object.values(cookJobChecks(before,withOnion,true,[1957])).every(Boolean)).toBe(true);
 expect(cookJobChecks(before,withOnion).assets).toBe(false);
 expect(cookJobChecks(before,after,true,[1957]).gained).toBe(false);
 expect(cookJobChecks(before,snapshot({...after,pack:[...after.pack,{id:1957,count:2}]}),true,[1957]).gained).toBe(false);
});
test('eaten food may only go down',()=>{
 const ate=snapshot({...after,bank:[{id:995,count:123},{id:379,count:2}]});
 expect(cookJobChecks(before,ate).assets).toBe(false);
 expect(Object.values(cookJobChecks(before,ate,true,[],[],[379])).every(Boolean)).toBe(true);
 expect(cookJobChecks(before,snapshot({...after,bank:[{id:995,count:123},{id:379,count:4}]}),true,[],[],[379]).eaten).toBe(false);
});
test('a gained item listed n times must rise by n',()=>{
 const withWool=snapshot({...after,pack:[...after.pack,...Array.from({length:8},()=>({id:1737,count:1}))]});
 expect(Object.values(cookJobChecks(before,withWool,true,Array(8).fill(1737))).every(Boolean)).toBe(true);
 expect(cookJobChecks(before,withWool,true,Array(7).fill(1737)).gained).toBe(false);
 expect(cookJobChecks(before,withWool,true,[1737]).gained).toBe(false);
});
test('a route amulet is one worn gain; without the worn list it breaks equipment',()=>{
 const worn=snapshot({...after,equipment:[...after.equipment,{id:552,count:1,slot:2}]});
 expect(Object.values(cookJobChecks(before,worn,true,[],[552])).every(Boolean)).toBe(true);
 expect(cookJobChecks(before,worn).equipment).toBe(false);
 expect(cookJobChecks(before,after,true,[],[552]).equipment).toBe(false);
 expect(cookJobChecks(before,snapshot({...worn,pack:[...worn.pack,{id:552,count:1}]}),true,[],[552]).equipment).toBe(false);
});
test('owned ingredients and surplus are used once; no new acquisition is claimed',()=>{
 const stocked=snapshot({pack:[{id:1944,count:2},{id:1927,count:1},{id:1933,count:1}],bank:[]});
 expect(Object.values(cookJobChecks(stocked,snapshot({...after,bank:[{id:1944,count:1}]}))).every(Boolean)).toBe(true);
 expect(cookJobChecks(stocked,snapshot({...after,bank:[]})).ingredients).toBe(false);
});

test('actual owner retains both children, checks observed effects and settles once on each exit',async()=>{
 for(const outcome of ['', 'gather','quest','close','logout','complete','missing','checkpoint']){
  const checkpoint=outcome==='checkpoint',failure=checkpoint?'':outcome;
  let colour=failure==='complete'?0x00f800:0xf80000,generation=1,xp=0,settlements=0;
  const client={ingame:true,varServ:{101:0},ifType:()=>({colour})};setEquipmentObserved(client,true);
  const state:any={player:{name:'helper1',hp:49,lifeId:0,respawnCount:0,level:0,worldX:checkpoint?3222:3092,worldZ:3242},
   inventory:[{id:1925,count:1},{id:1931,count:1},{id:379,count:3}],equipment:[]};
  let bank: any[]=[{id:995,count:123}];if(failure==='missing')state.inventory=state.inventory.filter((i:any)=>i.id!==1925);
  const s:any={name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
   sdk:{getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:false})},
   bankObservation:()=>({generation,items:bank,at:1}),
   bot:{openBank:async()=>{expect(checkpoint).toBe(false);generation++;return{success:true};},closeBank:async()=>({success:failure!=='close'})}};
  const open=spyOn(owner,'openBot').mockResolvedValue(s);
  const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
  const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,start,_cap,options)=>{
   expect(start).toBeNull();expect(options?.fromPack).toBe(checkpoint);
   if(!checkpoint)options?.onBank?.(s.bankObservation());
   if(failure==='gather')throw Error('interrupted gather');
   state.inventory=[{id:1944,count:1},{id:1927,count:1},{id:1933,count:1}];bank=[{id:995,count:123},{id:379,count:3}];generation++;
   return {ok:true,ticks:1,pack:state.inventory};
  });
  let completeCalled=0;
  const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{
   completeCalled++;
   if(failure==='quest')throw Error('hand-in failed');
   colour=0x00f800;client.varServ[101]=1;xp=7500;state.inventory=checkpoint?[{id:379,count:3}]:[];
   return {ok:true as const,detail:'observed'};
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const walk=spyOn(walking,'walkPath').mockResolvedValue({ok:true,ticks:1,detail:'arrived'} as any);
  const planned:any[]=[];
  const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(from,to,acct)=>{planned.push({from,to,coins:acct.coins});return {cost:1,legs:[{kind:'walk',to}]} as any;});
  const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});return {ok:true,ticks:1,detail:'arrived'} as any;});
  const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,ok,_detail,options)=>{
   settlements++;if(failure!=='logout')options?.log?.('LOGOUT logged-out');
   expect(ok).toBe(!failure||failure==='logout');return true;
  });
  try{
   if(!outcome){s.name='Iron_Test';state.player.name='Iron Test';}
   const result=await runQuestCookJob(s.name,2400,undefined,checkpoint);
   expect(result.ok).toBe(failure==='');expect(settlements).toBe(1);
   if(!failure)expect(result).toMatchObject({gather:{ok:true},quest:{ok:true},logout:true});
   // The retained-stock walk is one planned leg to the Draynor bank tile from the Lumbridge kitchen, with no fare.
   if(checkpoint)expect(planned).toEqual([{from:{x:3222,z:3242,level:0},to:{x:3092,z:3243,level:0},coins:0}]);
   if(checkpoint)expect(walk).not.toHaveBeenCalled();
   if(!failure&&!checkpoint)expect(planned).toEqual([]);
   if(['gather','missing','complete'].includes(failure))expect(completeCalled).toBe(0);
  }finally{for(const spy of [open,starter,gather,complete,walker,walk,plan,route,settle])spy.mockRestore();}
 }
});

test('bank-first route picks the shears, banks the kit at Draynor and ends in the kitchen',async()=>{
 for(const outcome of ['','onion']){
  let colour=0xf80000,generation=1,xp=0;
  const client={ingame:true,varServ:{101:0},ifType:()=>({colour})};setEquipmentObserved(client,true);
  const state:any={player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3222,worldZ:3222},
   inventory:[{id:1925,count:1},{id:1931,count:1},{id:315,count:1},{id:590,count:1},{id:882,count:25}],equipment:[],
   groundItems:[{id:1735,x:3152,z:3306}]};
  let bank:any[]=[];
  const s:any={name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
   sdk:{getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:false})},
   bankObservation:()=>({generation,items:bank,at:1}),
   direct:async(m:any)=>{expect(m).toMatchObject({type:'pickupItem',x:3152,z:3306,itemId:1735});state.inventory.push({id:1735,count:1});state.groundItems=[];return {success:true};},
   bot:{openBank:async()=>{generation++;return{success:true};},closeBank:async()=>({success:true})}};
  const open=spyOn(owner,'openBot').mockResolvedValue(s);
  const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
  const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,_start,_cap,options)=>{
   expect(options?.stayAtFarm).toBe(true);
   state.inventory=[{id:1944,count:1},{id:1927,count:1},{id:1933,count:1},{id:315,count:1},{id:590,count:1},{id:882,count:25}];
   Object.assign(state.player,{worldX:3165,worldZ:3307});
   return {ok:true,ticks:1,pack:state.inventory};
  });
  const deposit=spyOn(cookJobRuntime,'depositPack').mockImplementation(async(_s,keep)=>{
   const out=state.inventory.filter((i:any)=>!keep!(i));state.inventory=state.inventory.filter((i:any)=>keep!(i));bank=[...bank,...out];generation++;return out.length;
  });
  const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{
   colour=0x00f800;client.varServ[101]=1;xp=7500;state.inventory=state.inventory.filter((i:any)=>![1944,1927,1933].includes(i.id));
   Object.assign(state.player,{worldX:3208,worldZ:3214});
   return {ok:true as const,detail:'observed'};
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const walk=spyOn(walking,'walkPath').mockImplementation(async(_w,points:any)=>{Object.assign(state.player,{worldX:points[0].x,worldZ:points[0].z});return {ok:true,ticks:1,detail:'arrived'} as any;});
  const planned:any[]=[];
  const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(_from,to)=>{planned.push(to);return {cost:1,legs:[{kind:'walk',to}]} as any;});
  const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});return {ok:true,ticks:1,detail:'arrived'} as any;});
  const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
  try{
   const result=await runQuestCookJob('helper1',2400,undefined,true,outcome==='onion',true);
   expect(result.ok).toBe(outcome==='');
   if(outcome===''){
    expect(planned).toEqual([{x:3092,z:3243,level:0},{x:3207,z:3218,level:0}]);
    expect(state.inventory.map((i:any)=>i.id).sort()).toEqual([1735,315]);
    expect(result.checks).toMatchObject({gained:true,assets:true,bank:true});
    expect(result.after?.position).toEqual({x:3208,z:3214,level:0});
   }
   if(outcome==='onion')expect(gather).not.toHaveBeenCalled();
  }finally{for(const spy of [open,starter,gather,deposit,complete,walker,walk,plan,route,settle])spy.mockRestore();}
 }
});

test('Cook caller requires the bounded starter before quest entry or acquisition',async()=>{
 const state:any={player:{name:'helper1',hp:10,lifeId:1,respawnCount:0,level:0,worldX:3094,worldZ:3106},inventory:[],equipment:[]};
 const s:any={name:'helper1',tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),sdk:{getState:()=>state},bot:{skipTutorial:async()=>{throw Error('legacy tutorial path');}}};
 const starterCalls:{n:number}={n:0};
 const open=spyOn(owner,'openBot').mockResolvedValue(s),starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async(session,stop)=>{
  starterCalls.n++;expect(session).toBe(s);expect(stop?.()).toBe(false);throw Error('starter entry deadline: grant unobserved');
 });
 const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async()=>{throw Error('must not acquire before starter grant');});
 const completeCalls={n:0};
 const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{completeCalls.n++;throw Error('must not hand in before starter grant');});
 const settle=spyOn(owner,'settle').mockResolvedValue(true);
 try{
  const result=await runQuestCookJob('helper1',2400);
  expect(result).toMatchObject({ok:false,detail:expect.stringContaining('starter entry deadline')});
  expect(starterCalls.n).toBe(1);expect(gather).not.toHaveBeenCalled();expect(completeCalls.n).toBe(0);
  expect(settle).toHaveBeenCalledTimes(1);
 }finally{for(const spy of [open,starter,gather,complete,settle])spy.mockRestore();}
});

test('the drink after an earlier hand-in takes no item and no coin',()=>{
 const b=snapshot({magicXp:0,quest:'started',pack:[{id:995,count:20}]}),a=snapshot({...b,quest:'complete',qp:1,magicXp:8125});
 expect(Object.values(hettyDrinkChecks(b,a)).every(Boolean)).toBe(true);
 for(const change of [{magicXp:0},{qp:0},{quest:'started' as const},{lifeId:1},{pack:[]}])expect(Object.values(hettyDrinkChecks(b,{...a,...change})).every(Boolean)).toBe(false);
});
test('Hetty checks exact price-limited purchases, reward, inputs, assets and life',()=>{
 const b=snapshot({magicXp:0,pack:[{id:1277,count:1}],bank:[{id:995,count:25}]});
 const a=snapshot({...b,quest:'complete',qp:1,magicXp:8125,bank:[{id:995,count:21}],bankGeneration:2});
 const prices=[{id:221,coins:3},{id:2132,coins:1}];
 expect(Object.values(hettyJobChecks(b,a,prices)).every(Boolean)).toBe(true);
 for(const change of [{magicXp:8124},{qp:0},{quest:'started' as const},{lifeId:1},{hp:0},{pack:[]},{bank:[{id:995,count:20}]}]){
  expect(Object.values(hettyJobChecks(b,{...a,...change},prices)).every(Boolean)).toBe(false);
 }
 expect(hettyJobChecks(b,a,[...prices,prices[0]!]).purchases).toBe(false);
 // A cast on the way takes its own runes and gives its own Magic XP, and nothing else.
 const mage={...b,pack:[...b.pack,{id:563,count:2}]},landed={...a,magicXp:8125+410,pack:[...a.pack,{id:563,count:1}]},cast=[{runes:{563:1},magicXp:410}];
 expect(Object.values(hettyJobChecks(mage,landed,prices,[],true,cast)).every(Boolean)).toBe(true);
 expect(hettyJobChecks(mage,landed,prices)).toMatchObject({assets:false,reward:false});
 const travel=[{id:'npc:captain_barnaby:brimhaven@2679,3275',coins:30,packBefore:80,packAfter:50},
  {id:'npc:customs_officer:port-sarim@2953,3147',coins:30,packBefore:50,packAfter:20}];
 const western=snapshot({...b,pack:[{id:995,count:80},{id:1933,count:3}],bank:[{id:995,count:19895}]});
 const paid=snapshot({...a,pack:[],bank:[{id:995,count:19911},{id:1933,count:3}]});
 expect(Object.values(hettyJobChecks(western,paid,prices,travel)).every(Boolean)).toBe(true);
 expect(hettyJobChecks(western,paid,prices).coins).toBe(false);
 expect(hettyJobChecks(western,paid,prices,[{...travel[0]!,packAfter:49},travel[1]!]).travel).toBe(false);

 const stocked=snapshot({...b,pack:[{id:1277,count:1},{id:300,count:2},{id:2142,count:2},{id:221,count:2},{id:1957,count:2}]});
 const retained=snapshot({...a,pack:[{id:1277,count:1},{id:300,count:1},{id:2142,count:1},{id:221,count:1},{id:1957,count:1}],bank:b.bank});
 expect(Object.values(hettyJobChecks(stocked,retained,[])).every(Boolean)).toBe(true);
});

test('Hetty session leaves Tutorial Island with the bounded starter helper before quest observation and acquisition',async()=>{
 const grant=[[1351,1],[590,1],[303,1],[315,1],[1925,1],[1931,1],[2309,1],[1265,1],[1205,1],[1277,1],[1171,1],[841,1],[882,25],[556,25],[558,15],[555,6],[557,4],[559,2]].map(([id,count])=>({id:id!,count:count!}));
 for(const outcome of ['','starter','identity','quest','checkpoint','checkpoint-live','carry','carry-live','carry-extra','carry-banked','carry-from-bank']){
  const carry=outcome.startsWith('carry');
  const checkpoint=carry?'carry-pickaxe':outcome.startsWith('checkpoint');
  const failure=['checkpoint','carry','carry-from-bank'].includes(outcome)?'':outcome.endsWith('-live')?'live':outcome;
  // Registration state: Tutorial Island start, empty pack and bank, no quest list.
  let colour:number|undefined,generation=1,magic=0,settlements=0;const calls:string[]=[];
  const client={ingame:true,varServ:{101:0},ifType:()=>colour===undefined?undefined:{colour}};setEquipmentObserved(client,true);
  const state:any={player:{name:failure==='identity'?'other1':'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3094,worldZ:3106},inventory:[],equipment:[]};
  let bank:any[]=[],bankOpen=true;const ticks:(()=>void)[]=[];
  // The session observes the bank only while it is open.
  const s:any={name:'helper1',lifecycle:{domain:failure==='live'?'live':'practice'},client,tick:()=>0,onTick:(f:()=>void)=>{ticks.push(f);return()=>{};},ended:new Promise(()=>{}),
   sdk:{getState:()=>state,getSkillXp:(skill:string)=>skill==='Magic'?magic:0,getDialog:()=>({isOpen:false})},
   bankObservation:()=>bankOpen?{generation,items:bank,at:1}:null,
   bot:{openBank:async()=>{expect(checkpoint).toBe(false);bankOpen=true;generation++;return{success:true};},closeBank:async()=>{bankOpen=false;return{success:true};}}};
  const open=spyOn(owner,'openBot').mockResolvedValue(s);
  const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async(_s,stop)=>{
   calls.push('starter');expect(stop?.()).toBe(false);
   if(failure==='starter')throw Error('starter entry deadline: mainland, tutorial grant or dialogue unobserved');
   Object.assign(state.player,{worldX:3222,worldZ:3218});state.inventory=grant.map(i=>({...i}));bank=[{id:995,count:25}];colour=0xf80000;
   if(failure==='carry-extra')state.inventory=[...state.inventory,{id:1265,count:1}];
   if(outcome==='carry-from-bank'){state.inventory=state.inventory.filter((item:any)=>item.id!==1265);bank=[...bank,{id:1265,count:1}];}
  });
  const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,key,start,_cap,options)=>{
   calls.push('gather');expect(key).toBe('hetty');expect(start).toBeNull();
   expect(options?.retainPackId).toBe(carry?1265:undefined);
   options?.onBank?.(s.bankObservation());
   state.inventory=[...state.inventory,{id:1957,count:1},{id:221,count:1},{id:2146,count:1}];bank=[{id:995,count:21}];generation++;
   // The bank visit takes a banked retained pickaxe back out.
   if(outcome==='carry-from-bank')state.inventory=[...state.inventory,{id:1265,count:1}];
   if(failure==='carry-banked'){
    state.inventory=state.inventory.filter((item:any)=>item.id!==1265);bank.push({id:1265,count:1});
   }
   for(const f of ticks)f();bankOpen=false;
   return {ok:true,ticks:1,pack:state.inventory,purchases:[{id:221,coins:3},{id:2132,coins:1}]} as any;
  });
  let completeCalled=0;
  const complete=spyOn(cookJobRuntime,'completeHetty').mockResolvedValue(async()=>{
   completeCalled++;
   if(failure==='quest'){
    Object.assign(state.player,{worldX:2958,worldZ:3203,combat:{inCombat:true,targetType:'npc',targetIndex:7}});
    throw Error('no rat tail');
   }
   calls.push('quest');colour=0x00f800;client.varServ[101]=1;magic=8125;
   state.inventory=state.inventory.filter((i:any)=>![1957,221,2146].includes(i.id));
   return {ok:true,detail:'observed'} as any;
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const walk=spyOn(walking,'walkPath').mockImplementation(async(_s,points,options)=>{
   if(state.player.combat?.inCombat){
    expect(points).toEqual([{x:2956,z:3206,tol:0},{x:2956,z:3214,tol:1}]);
    expect(options?.maxTicks).toBe(32);calls.push('retreat');
    state.player.combat={inCombat:false,targetType:'none',targetIndex:-1};
   }
   return {ok:true,ticks:1,detail:'arrived'} as any;
  });
  const planned:any[]=[];
  const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(from,to,acct)=>{planned.push({from,to,coins:acct.coins});return {cost:1,legs:[{kind:'walk',to}]} as any;});
  const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});return {ok:true,ticks:1,detail:'arrived'} as any;});
  const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,ok,_detail,options)=>{
   settlements++;options?.log?.('LOGOUT logged-out');expect(ok).toBe(!failure);
   if(failure==='quest')expect(state.player.combat.inCombat).toBe(false);
   return true;
  });
  try{
   if(!outcome){s.name='Iron_Test';state.player.name='Iron Test';}
   const result=await runQuestHettyJob(s.name,6000,undefined,checkpoint);
   expect(settlements).toBe(1);expect(result.logout).toBe(true);
   if(!failure){
    expect(result.ok).toBe(true);expect(calls).toEqual(['starter','gather','quest']);
    // The quest entry and costs start from the observed post-tutorial grant.
    expect(result.before?.position).toEqual({x:3222,z:3218,level:0});
    expect(result.before?.bank).toEqual(outcome==='carry-from-bank'?[{id:995,count:25},{id:1265,count:1}]:[{id:995,count:25}]);
    expect(Object.values(result.checks!).every(Boolean)).toBe(true);
    if(carry)expect(result.after?.pack.find(item=>item.id===1265)?.count).toBe(1);
    // Approach and walk back are each one planned leg to the unchanged destination tile, with no fare.
    // The route checkpoint ends at Hetty's house: no walk back and no bank check.
    expect(planned).toEqual([
     {from:{x:3222,z:3218,level:0},to:{x:2968,z:3206,level:0},coins:0},
     ...(checkpoint?[]:[{from:{x:2968,z:3206,level:0},to:{x:3092,z:3243,level:0},coins:0}]),
    ]);
    expect('bank' in result.checks!).toBe(!checkpoint);
    expect(result.after?.position).toEqual(checkpoint?{x:2968,z:3206,level:0}:{x:3092,z:3243,level:0});
   }else if(failure==='quest'){
    expect(result.ok).toBe(false);expect(result.detail).toBe('Error: no rat tail');
    expect(result.gather?.ok).toBe(true);expect(calls).toEqual(['starter','gather','retreat']);
   }else if(failure==='carry-banked'){
    expect(result.ok).toBe(false);expect(result.detail).toMatch(/gather did not retain the bronze pickaxe/);
    expect(calls).toEqual(['starter','gather']);expect(completeCalled).toBe(0);
   }else{
    expect(result.ok).toBe(false);expect(gather).not.toHaveBeenCalled();expect(completeCalled).toBe(0);
    expect(calls).toEqual(failure==='identity'?[]:['starter']);
    expect(result.detail).toMatch(failure==='starter'?/starter entry deadline/:failure==='live'?/needs a practice session/:failure==='carry-extra'?/at most one bronze pickaxe in the entry pack/:/identity mismatch/);
   }
  }finally{for(const spy of [open,starter,gather,complete,walker,walk,plan,route,settle])spy.mockRestore();}
 }
});

test('planned walk refuses a fare or bank-stop route and an unplannable one, and stops on the caller stop',async()=>{
 const state:any={player:{name:'helper1',level:0,worldX:3222,worldZ:3218}};
 const s:any={name:'helper1',tick:()=>0,onTick:()=>()=>{},sdk:{getState:()=>state}};
 const route=spyOn(cookJobRuntime,'walkRoute').mockResolvedValue({ok:true,ticks:1,detail:'arrived'} as any);
 const plans:any[]=[null,{cost:1,bank:true,legs:[]},{cost:1,legs:[{kind:'travel',travel:{coins:30}}]}];
 const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async()=>plans.shift());
 try{
  const to={x:3092,z:3243,tol:1};
  expect((await walkPlanned(s,to,{deadline:100,stop:()=>false})).detail).toBe('no HP-safe route 3222,3218 -> 3092,3243');
  expect((await walkPlanned(s,to,{deadline:100,stop:()=>false})).detail).toBe('unsupported route 3222,3218 -> 3092,3243');
  expect((await walkPlanned(s,to,{deadline:100,stop:()=>false})).detail).toBe('unsupported route 3222,3218 -> 3092,3243');
  // The plan never sees the runes of the pack: a teleport would only be refused.
  for(const call of plan.mock.calls)expect((call as any)[2]).toMatchObject({coins:0,counts:{lawrune:0}});
  plans.push({cost:1,legs:[{kind:'walk',to}]});
  expect(await walkPlanned(s,to,{deadline:100,stop:()=>true})).toEqual({ok:false,detail:'stopped'});
  expect(route).not.toHaveBeenCalled();
 }finally{route.mockRestore();plan.mockRestore();}
});

test('sendCookTalkPlan encodes Cook and Urhney plans at 5 events/tick and returns 0 on mock clients',async()=>{
 const {ClientProt}=await import('../../../vendor/rs-sdk/server/webclient/src/io/ClientProt');
 const {COOK_1_PLAN,COOK_2_PLAN}=await import('../../../scripts/generated/quest-cook');
 const {COOK_URHNEY_PLAN,sendCookTalkPlan}=await import('../src/quest/cook-job');
 expect(sendCookTalkPlan(undefined,COOK_1_PLAN)).toBe(0);
 expect(sendCookTalkPlan({chatModalId:4882},COOK_1_PLAN)).toBe(0);
 const packets:[number,number][]=[] ;
 let flushes=0;
 const client={chatModalId:4882,writeOpcode:(op:number)=>{packets.push([op,-1]);},out:{p1:()=>{},p2:(v:number)=>{packets[packets.length-1]![1]=v;}},flush:()=>{flushes++;}};
 expect(sendCookTalkPlan(client,COOK_1_PLAN)).toBe(2);
 expect(packets).toEqual([
  [ClientProt.RESUME_PAUSEBUTTON,4882],[ClientProt.IF_BUTTON,2482],[ClientProt.RESUME_PAUSEBUTTON,4882],
  [ClientProt.RESUME_PAUSEBUTTON,4882],[ClientProt.RESUME_PAUSEBUTTON,4882],[ClientProt.IF_BUTTON,2461],
  [ClientProt.RESUME_PAUSEBUTTON,4882],[ClientProt.RESUME_PAUSEBUTTON,4882],
 ]);
 packets.length=0;
 expect(sendCookTalkPlan(client,COOK_2_PLAN)).toBe(1);
 expect(packets).toHaveLength(5);
 packets.length=0;
 expect(sendCookTalkPlan(client,COOK_URHNEY_PLAN)).toBe(3);
 expect(packets.map(([op,v])=>op===ClientProt.RESUME_PAUSEBUTTON?'R':v)).toEqual(['R',2472,'R','R',2461,'R','R','R','R','R','R']);
 expect(flushes).toBe(3);
});

test('routeOnion stays at farm, skips fresh mill probe, picks Fred west onion before Cook, and enters kitchen directly',async()=>{
 let colour=0xf80000,xp=0;
 const events:string[]=[],planned:{from:any;to:any}[]=[];
 const client={ingame:true,varServ:{101:0},ifType:()=>({colour})};setEquipmentObserved(client,true);
 const state:any={player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3222,worldZ:3222},
  inventory:[{id:1925,count:1},{id:1931,count:1},{id:315,count:1}],equipment:[]};
 const s:any={name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
  sdk:{getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:false}),
   findNearbyLoc:(re:RegExp)=>re.test('Onion')?{id:3366,x:3188,z:3268,name:'Onion'}:null,
   sendInteractLoc:async(x:number,z:number,id:number,op:number)=>{
    events.push(`onion:${x},${z},${id},${op}`);
    state.inventory.push({id:1957,count:1});
    return {success:true};
   }},
  bot:{interactLoc:async()=>{throw Error('direct sendInteractLoc should handle onion');}}};
 const open=spyOn(owner,'openBot').mockResolvedValue(s);
 const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
 const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,_start,_cap,options)=>{
  expect(options?.fromPack).toBe(true);
  expect(options?.stayAtFarm).toBe(true);
  expect(options?.freshBinEmpty).toBe(true);
  state.inventory=[{id:1944,count:1},{id:1927,count:1},{id:1933,count:1},{id:315,count:1}];
  Object.assign(state.player,{worldX:3165,worldZ:3307});
  events.push('gather');
  return {ok:true,ticks:1,pack:state.inventory};
 });
 const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{
  events.push(`complete@${state.player.worldX},${state.player.worldZ}`);
  expect(state.inventory.some((i:any)=>i.id===1957)).toBe(true);
  colour=0x00f800;client.varServ[101]=1;xp=7500;
  state.inventory=state.inventory.filter((i:any)=>![1944,1927,1933].includes(i.id));
  return {ok:true as const,detail:'observed'};
 });
 const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
 const walk=spyOn(walking,'walkPath').mockImplementation(async(_w,points:any)=>{
  Object.assign(state.player,{worldX:points[0].x,worldZ:points[0].z});
  return {ok:true,ticks:1,detail:'arrived'} as any;
 });
 const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(from,to)=>{
  planned.push({from,to});return {cost:1,legs:[{kind:'walk',to}]} as any;
 });
 const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{
  Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});
  return {ok:true,ticks:1,detail:'arrived'} as any;
 });
 const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
 try{
  const res=await runQuestCookJob('helper1',2400,undefined,true,true,false,false);
  expect(res.ok).toBe(true);
  expect(events).toEqual(['gather','onion:3188,3268,3366,2','complete@3208,3214']);
  expect(planned.map(p=>p.to)).toEqual([{x:3188,z:3268,level:0},{x:3208,z:3214,level:0},{x:3092,z:3243,level:0}]);
  expect(res.checks).toMatchObject({gained:true,assets:true,quest:true});
 }finally{for(const spy of [open,starter,gather,complete,walker,walk,plan,route,settle])spy.mockRestore();}
});

test('routeUrhney bursts Father Urhney and Cook dialogues via sendCookTalkPlan, wears amulet, and uses non-blocking bank close',async()=>{
 const {completeCook}=await import('../../../scripts/generated/quest-cook');
 const {questDefinitions}=await import('../../core/src/quest-status');
 const cookId=questDefinitions().find(q=>q.name==="Cook's Assistant")!.id;
 const ghostId=questDefinitions().find(q=>q.name==='The Restless Ghost')!.id;
 let cookColour=0xf80000,ghostColour=0xf8f800,generation=1,xp=0,tick=0;
 const packets:[number,number][]=[] ;
 const talks:number[]=[];
 let modalClosed=0;
 const client:any={ingame:true,varServ:{101:0},chatModalId:-1,
  ifType:(id:number)=>id===cookId?{colour:cookColour}:id===ghostId?{colour:ghostColour}:{colour:0xf80000},
  writeOpcode:(op:number)=>{packets.push([op,-1]);},
  out:{p1:()=>{},p2:(v:number)=>{packets[packets.length-1]![1]=v;}},
  flush:()=>{
   if(packets.length===11){state.inventory.push({id:552,count:1,slot:9});ghostColour=0xf8f800;client.chatModalId=4882;}
   else if(packets.length===8){cookColour=0xf8f800;client.chatModalId=-1;}
   else if(packets.length===5){cookColour=0x00f800;client.varServ[101]=1;xp=7500;state.inventory=state.inventory.filter((i:any)=>![1944,1927,1933].includes(i.id));client.chatModalId=-1;}
  }};
 setEquipmentObserved(client,true);
 const state:any={player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3222,worldZ:3222},
  inventory:[{id:1925,count:1,slot:0},{id:1931,count:1,slot:1},{id:315,count:1,slot:2},{id:590,count:1,slot:3}],
  equipment:[],groundItems:[{id:1735,x:3152,z:3306}],nearbyLocs:[],
  nearbyNpcs:[
   {id:458,index:11,name:'Father Urhney',x:3234,z:3154,reachable:true},
   {id:278,index:12,name:'Cook',x:3209,z:3215,reachable:true},
  ]};
 let bank:any[]=[];
 const s:any={name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>tick,onTick:()=>()=>{},ended:new Promise(()=>{}),
  sdk:{getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:client.chatModalId!==-1,isWaiting:false,options:[]}),
   sendCloseModal:async()=>{modalClosed++;return {success:true};},
   sendTalkToNpc:async(idx:number)=>{talks.push(idx);packets.length=0;client.chatModalId=4882;return {success:true};}},
  bankObservation:()=>({generation,items:bank,at:1}),
  direct:async(m:any)=>{
   if(m.type==='pickupItem'){state.inventory.push({id:1735,count:1,slot:4});state.groundItems=[];}
   else if(m.type==='useInventoryItem'){state.inventory=state.inventory.filter((i:any)=>i.id!==552);state.equipment.push({id:552,count:1,slot:2});client.chatModalId=-1;}
   return {success:true};
  },
  bot:{openBank:async()=>{generation++;return {success:true};},closeBank:async()=>{throw Error('non-blocking sendCloseModal expected');},talkTo:async()=>{throw Error('direct sendTalkToNpc expected');}}};
 const open=spyOn(owner,'openBot').mockResolvedValue(s);
 const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
 const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async()=>{
  state.inventory=[{id:1944,count:1,slot:0},{id:1927,count:1,slot:1},{id:1933,count:1,slot:2},{id:315,count:1,slot:3},{id:590,count:1,slot:4}];
  Object.assign(state.player,{worldX:3165,worldZ:3307});
  return {ok:true,ticks:1,pack:state.inventory};
 });
 const deposit=spyOn(cookJobRuntime,'depositPack').mockImplementation(async(_s,keep)=>{
  const out=state.inventory.filter((i:any)=>!keep!(i));state.inventory=state.inventory.filter((i:any)=>keep!(i));bank=[...bank,...out];generation++;return out.length;
 });
 const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(completeCook as any);
 const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
 const walkCalls:any[]=[];
 const walk=spyOn(walking,'walkPath').mockImplementation(async(_w,points:any)=>{
  walkCalls.push(points);
  Object.assign(state.player,{worldX:points.at(-1).x,worldZ:points.at(-1).z});
  return {ok:true,ticks:1,detail:'arrived'} as any;
 });
 const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
 const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{
  Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});
  return {ok:true,ticks:1,detail:'arrived'} as any;
 });
 const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
 try{
  const res=await runQuestCookJob('helper1',2400,undefined,true,false,true,true);
  expect(res.ok).toBe(true);
  expect(modalClosed).toBe(1);
  expect(talks).toEqual([11,12,12]);
  // Shears walk uses tol:2; kitchen entry trims the intermediate 3207,3216 tol:0 stop to a single 3208,3214 tol:1 step.
  expect(walkCalls[0]).toEqual([{x:3152,z:3306,tol:2}]);
  expect(walkCalls.at(-1)).toEqual([{x:3208,z:3214,tol:1}]);
  expect(res.checks).toMatchObject({quest:true,gained:true,equipment:true,bank:true});
 }finally{for(const spy of [open,starter,gather,deposit,complete,walker,walk,plan,route,settle])spy.mockRestore();}
});

test('pickCookPenSheep prefers reachable pen sheep, applies +4 escape penalty instead of hard-skip, and biases toward the SE exit gate',()=>{
 const escaped=new Map([[1,10]]);
 // Unreachable closer sheep loses to reachable sheep; outside-pen sheep is filtered out.
 expect(pickCookPenSheep([
  {id:43,index:9,distance:1,x:3210,z:3262,reachable:false},
  {id:43,index:8,distance:1,x:3215,z:3262,reachable:true},
  {id:43,index:2,distance:4,x:3200,z:3270,reachable:true},
 ],new Map(),10,8)?.index).toBe(2);
 // Escaped sheep within 5 ticks takes +4 penalty: closer alternative wins, distant alternative across pen does not.
 expect(pickCookPenSheep([
  {id:43,index:1,distance:2,x:3205,z:3266,reachable:true},
  {id:43,index:2,distance:5,x:3205,z:3266,reachable:true},
 ],escaped,13,8)?.index).toBe(2);
 expect(pickCookPenSheep([
  {id:43,index:1,distance:2,x:3205,z:3266,reachable:true},
  {id:43,index:3,distance:12,x:3205,z:3266,reachable:true},
 ],escaped,13,8)?.index).toBe(1);
 // Penalty expires after 5 ticks.
 expect(pickCookPenSheep([
  {id:43,index:1,distance:2,x:3205,z:3266,reachable:true},
  {id:43,index:2,distance:4,x:3205,z:3266,reachable:true},
 ],escaped,16,8)?.index).toBe(1);
 // Equal-distance tie breaks SE toward exit gate (3211,3262), and final shears prefer SE over NW backtracking.
 expect(pickCookPenSheep([
  {id:43,index:10,distance:3,x:3195,z:3274,reachable:true},
  {id:43,index:11,distance:3,x:3209,z:3263,reachable:true},
 ],new Map(),20,8)?.index).toBe(11);
 expect(pickCookPenSheep([
  {id:43,index:10,distance:3,x:3198,z:3273,reachable:true},
  {id:43,index:11,distance:5,x:3209,z:3263,reachable:true},
 ],new Map(),20,1)?.index).toBe(11);
});

test('routeWestFirst uses x=3098 east-wall bank approach with fallback, climbs stile at 3197,3277 tol 1, and shears 8 wool cleanly',async()=>{
 const {questDefinitions}=await import('../../core/src/quest-status');
 const cookId=questDefinitions().find(q=>q.name==="Cook's Assistant")!.id;
 const ghostId=questDefinitions().find(q=>q.name==='The Restless Ghost')!.id;
 for(const mode of ['east-wall','hurt-fallback'] as const){
  let cookColour=0xf80000,ghostColour=0xf8f800,generation=1,xp=0,tick=0;
  const listeners=new Set<()=>void>();
  const planned:{x:number;z:number}[]=[],walkPaths:any[]=[],directWalks:any[]=[],stileOps:number[][]=[],sheared:number[]=[];
  const client:any={ingame:true,varServ:{101:0},chatModalId:-1,
   ifType:(id:number)=>id===cookId?{colour:cookColour}:id===ghostId?{colour:ghostColour}:{colour:0xf80000}};
  setEquipmentObserved(client,true);
  const state:any={
   player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3222,worldZ:3222,combat:{inCombat:false}},
   inventory:[{id:1925,count:1,slot:0},{id:1931,count:1,slot:1},{id:315,count:1,slot:2},{id:590,count:1,slot:3}],
   equipment:[],
   groundItems:[{id:1735,x:3152,z:3306}],
   nearbyLocs:[{id:993,x:3197,z:3276,name:'Stile',optionsWithIndex:[{text:'Climb-over',opIndex:1}]}],
   nearbyNpcs:[
    {id:458,index:11,name:'Father Urhney',x:3234,z:3154,reachable:true},
    ...Array.from({length:8},(_,i)=>({id:43,index:30+i,name:'Sheep',x:3200+i,z:3270-i,distance:2+i,reachable:true})),
   ],
   gameMessages:[],
  };
  let bank:any[]=[];
  const stepTick=()=>{tick++;for(const cb of [...listeners])cb();};
  const s:any={
   name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>tick,
   onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
   ended:new Promise(()=>{}),
   sdk:{
    getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:false,isWaiting:false,options:[]}),
    sendCloseModal:async()=>({success:true}),
    sendTalkToNpc:async()=>{state.inventory.push({id:552,count:1,slot:9});return {success:true};},
    sendInteractLoc:async(x:number,z:number,id:number,op:number)=>{
     stileOps.push([x,z,id,op]);
     Object.assign(state.player,{worldX:3197,worldZ:3275});
     return {success:true};
    },
    sendUseItemOnNpc:async(_slot:number,idx:number)=>{
     sheared.push(idx);
     // Mutate player in place to prove shearAtPen tracks primitive lastX/lastZ rather than object identity.
     state.player.worldX+=1;
     stepTick();
     state.inventory.push({id:1737,count:1,slot:10+sheared.length});
     state.nearbyNpcs=state.nearbyNpcs.filter((n:any)=>n.index!==idx);
     return {success:true};
    },
   },
   bankObservation:()=>({generation,items:bank,at:1}),
   direct:async(m:any)=>{
    if(m.type==='walkTo'){
     directWalks.push({x:m.x,z:m.z,running:m.running});
     if(mode==='east-wall'){state.player.worldX=m.x;state.player.worldZ=m.z;}
     else{state.player.hp=8;state.player.combat={inCombat:true};}
     stepTick();
    }else if(m.type==='pickupItem'){state.inventory.push({id:1735,count:1,slot:4});state.groundItems=[];}
    else if(m.type==='useInventoryItem'){state.inventory=state.inventory.filter((i:any)=>i.id!==552);state.equipment.push({id:552,count:1,slot:2});}
    return {success:true};
   },
   bot:{openBank:async()=>{generation++;return {success:true};},closeBank:async()=>({success:true}),talkTo:async()=>({success:true})},
  };
  const open=spyOn(owner,'openBot').mockResolvedValue(s);
  const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
  const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,_start,_cap,options)=>{
   expect(options?.westFirst).toBeDefined();
   state.player.worldX=3165;state.player.worldZ=3307;
   await options!.westFirst!.afterFlour();
   state.inventory=[...state.inventory.filter((i:any)=>![1925,1931].includes(i.id)),{id:1944,count:1},{id:1927,count:1},{id:1933,count:1}];
   return {ok:true,ticks:1,pack:state.inventory};
  });
  const deposit=spyOn(cookJobRuntime,'depositPack').mockImplementation(async(_s,keep)=>{
   const out=state.inventory.filter((i:any)=>!keep!(i));state.inventory=state.inventory.filter((i:any)=>keep!(i));bank=[...bank,...out];generation++;return out.length;
  });
  const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{
   cookColour=0x00f800;client.varServ[101]=1;xp=7500;
   state.inventory=state.inventory.filter((i:any)=>![1944,1927,1933].includes(i.id));
   Object.assign(state.player,{worldX:3208,worldZ:3214});
   return {ok:true as const,detail:'observed'};
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const walk=spyOn(walking,'walkPath').mockImplementation(async(_w,points:any)=>{
   walkPaths.push(points);
   Object.assign(state.player,{worldX:points.at(-1).x,worldZ:points.at(-1).z});
   return {ok:true,ticks:1,detail:'arrived'} as any;
  });
  const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(_from,to)=>{
   planned.push({x:to.x,z:to.z});
   return {cost:1,legs:[{kind:'walk',to}]} as any;
  });
  const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{
   Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});
   return {ok:true,ticks:1,detail:'arrived'} as any;
  });
  const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
  try{
   const res=await runQuestCookJob('helper1',2400,undefined,true,false,true,true,true);
   expect(res.ok).toBe(true);
   expect(directWalks).toEqual([{x:3098,z:3247,running:true}]);
   expect(stileOps).toEqual([[3197,3276,993,1]]);
   expect(sheared).toHaveLength(8);
   // Stile approach lands at 3197,3277 (tol 1), never stopping north at 3197,3278 tol 0.
   expect(planned).toContainEqual({x:3197,z:3277});
   expect(planned).not.toContainEqual({x:3197,z:3278});
   if(mode==='east-wall'){
    expect(planned).toContainEqual({x:3098,z:3225});
    expect(walkPaths.some(pts=>pts.some((pt:any)=>pt.x===3092&&pt.z===3245&&pt.tol===1))).toBe(true);
   }else{
    expect(walkPaths.some(pts=>pts.some((pt:any)=>pt.x===3092&&pt.z===3243))).toBe(true);
   }
  }finally{for(const spy of [open,starter,gather,deposit,complete,walker,walk,plan,route,settle])spy.mockRestore();}
 }
});

test('cookJobChecks tracks items moved from pack to equipment via equipped list',()=>{
 const b=snapshot({pack:[{id:1925,count:1},{id:1931,count:1},{id:1265,count:1},{id:1351,count:1}],bank:[{id:995,count:123}]});
 const a=snapshot({quest:'complete',qp:1,cookingXp:300,pack:[],bank:[{id:995,count:123},{id:1351,count:1}],equipment:[{id:1265,count:1,slot:3}],bankGeneration:2});
 expect(Object.values(cookJobChecks(b,a,true,[],[],[],[1265])).every(Boolean)).toBe(true);
 // Without equipped list, moving 1265 from pack to equipment fails both assets and equipment.
 expect(cookJobChecks(b,a).assets).toBe(false);
 expect(cookJobChecks(b,a).equipment).toBe(false);
 // Keeping a duplicate in pack or lacking it at entry fails equipment check.
 expect(cookJobChecks(b,snapshot({...a,pack:[{id:1265,count:1}]}),true,[],[],[],[1265]).equipment).toBe(false);
 expect(cookJobChecks(snapshot({...b,pack:[{id:1925,count:1},{id:1931,count:1},{id:1351,count:1}]}),a,true,[],[],[],[1265]).equipment).toBe(false);
});

test('routeWearPickaxe equips bronze pickaxe during walk and banks bronze axe for 27-slot Sheep packing',async()=>{
 const {questDefinitions}=await import('../../core/src/quest-status');
 const cookId=questDefinitions().find(q=>q.name==="Cook's Assistant")!.id;
 const ghostId=questDefinitions().find(q=>q.name==='The Restless Ghost')!.id;
 let cookColour=0xf80000,ghostColour=0xf8f800,generation=1,xp=0,tick=0;
 const listeners=new Set<()=>void>();
 const wornCalls:number[]=[];
 const client:any={ingame:true,varServ:{101:0},chatModalId:-1,
  ifType:(id:number)=>id===cookId?{colour:cookColour}:id===ghostId?{colour:ghostColour}:{colour:0xf80000}};
 setEquipmentObserved(client,true);
 const state:any={
  player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3222,worldZ:3222,combat:{inCombat:false}},
  inventory:[
   {id:1925,count:1,slot:0},{id:1931,count:1,slot:1},{id:315,count:1,slot:2},{id:2309,count:1,slot:3},
   {id:1265,count:1,slot:4},{id:1351,count:1,slot:5},{id:590,count:1,slot:6},
  ],
  equipment:[],
  groundItems:[{id:1735,x:3152,z:3306}],
  nearbyLocs:[{id:993,x:3197,z:3276,name:'Stile',optionsWithIndex:[{text:'Climb-over',opIndex:1}]}],
  nearbyNpcs:[
   {id:458,index:11,name:'Father Urhney',x:3234,z:3154,reachable:true},
   ...Array.from({length:8},(_,i)=>({id:43,index:30+i,name:'Sheep',x:3200+i,z:3270-i,distance:2+i,reachable:true})),
  ],
  gameMessages:[],
 };
 let bank:any[]=[];
 const stepTick=()=>{tick++;for(const cb of [...listeners])cb();};
 const s:any={
  name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  ended:new Promise(()=>{}),
  sdk:{
   getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:false,isWaiting:false,options:[]}),
   sendCloseModal:async()=>({success:true}),
   sendTalkToNpc:async()=>{state.inventory.push({id:552,count:1,slot:9});return {success:true};},
   sendInteractLoc:async()=>{Object.assign(state.player,{worldX:3197,worldZ:3275});return {success:true};},
   sendUseItemOnNpc:async(_slot:number,idx:number)=>{
    stepTick();
    state.inventory.push({id:1737,count:1,slot:10+state.inventory.length});
    state.nearbyNpcs=state.nearbyNpcs.filter((n:any)=>n.index!==idx);
    return {success:true};
   },
  },
  bankObservation:()=>({generation,items:bank,at:1}),
  direct:async(m:any)=>{
   if(m.type==='walkTo'){state.player.worldX=m.x;state.player.worldZ=m.z;stepTick();}
   else if(m.type==='pickupItem'){state.inventory.push({id:1735,count:1,slot:7});state.groundItems=[];}
   else if(m.type==='useInventoryItem'){
    const item=state.inventory.find((i:any)=>i.slot===m.slot);
    if(item){
     wornCalls.push(item.id);
     state.inventory=state.inventory.filter((i:any)=>i.slot!==m.slot);
     state.equipment.push({id:item.id,count:1,slot:item.id===552?2:3});
    }
   }
   return {success:true};
  },
  bot:{openBank:async()=>{generation++;return {success:true};},closeBank:async()=>({success:true}),talkTo:async()=>({success:true})},
 };
 const open=spyOn(owner,'openBot').mockResolvedValue(s);
 const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
 const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,_start,_cap,options)=>{
  state.player.worldX=3165;state.player.worldZ=3307;
  await options!.westFirst!.afterFlour();
  state.inventory=[...state.inventory.filter((i:any)=>![1925,1931].includes(i.id)),{id:1944,count:1},{id:1927,count:1},{id:1933,count:1}];
  return {ok:true,ticks:1,pack:state.inventory};
 });
 const deposit=spyOn(cookJobRuntime,'depositPack').mockImplementation(async(_s,keep)=>{
  const out=state.inventory.filter((i:any)=>!keep!(i));state.inventory=state.inventory.filter((i:any)=>keep!(i));bank=[...bank,...out];generation++;return out.length;
 });
 const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{
  cookColour=0x00f800;client.varServ[101]=1;xp=7500;
  state.inventory=state.inventory.filter((i:any)=>![1944,1927,1933].includes(i.id));
  Object.assign(state.player,{worldX:3208,worldZ:3214});
  return {ok:true as const,detail:'observed'};
 });
 const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
 const walk=spyOn(walking,'walkPath').mockImplementation(async(_w,points:any)=>{
  Object.assign(state.player,{worldX:points.at(-1).x,worldZ:points.at(-1).z});
  return {ok:true,ticks:1,detail:'arrived'} as any;
 });
 const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
 const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{
  Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});
  return {ok:true,ticks:1,detail:'arrived'} as any;
 });
 const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
 try{
  const res=await runQuestCookJob('helper1',2400,undefined,true,false,true,true,true,true);
  expect(res.ok).toBe(true);
  expect(wornCalls).toEqual([1265,552]);
  // Bronze pickaxe (1265) and amulet (552) are worn; bronze axe (1351) is banked; pack has shears + food + 8 wool = 11 slots.
  expect(res.after?.equipment.map(e=>e.id).sort((a,b)=>a-b)).toEqual([552,1265]);
  expect(bank.map(i=>i.id).sort((a,b)=>a-b)).toEqual([590,1351]);
  expect(state.inventory.some((i:any)=>i.id===1351||i.id===1265)).toBe(false);
  expect(state.inventory).toHaveLength(11);
  expect(res.checks).toMatchObject({quest:true,assets:true,equipment:true,bank:true});
  // Refuses wear-pickaxe flag without bank-first.
  cookColour=0xf80000;
  state.inventory=[{id:1925,count:1,slot:0},{id:1931,count:1,slot:1},{id:1265,count:1,slot:2}];
  state.equipment=[];
  const bad=await runQuestCookJob('helper1',2400,undefined,true,false,false,false,false,true);
  expect(bad.ok).toBe(false);
  expect(bad.detail).toMatch(/wear-pickaxe route needs bank-first/);
 }finally{for(const spy of [open,starter,gather,deposit,complete,walker,walk,plan,route,settle])spy.mockRestore();}
});

test('Hetty skipBankIfReady skips bank observation with worn pickaxe and inherited pack, and supports bank fallback',async()=>{
 for(const mode of ['skip-bank','fallback-bank','missing-pickaxe'] as const){
  let colour=0xf80000,generation=1,magic=0;
  const client={ingame:true,varServ:{101:3},ifType:()=>({colour})};setEquipmentObserved(client,true);
  const state:any={
   player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3248,worldZ:3193},
   inventory:[
    {id:1735,count:1},{id:1759,count:1},{id:1759,count:1},{id:1759,count:1},{id:1759,count:1},
    {id:995,count:60},{id:1438,count:1},{id:2309,count:1},{id:315,count:1},{id:1957,count:1},
   ],
   equipment:mode==='missing-pickaxe'?[{id:552,count:1,slot:2}]:[{id:552,count:1,slot:2},{id:1265,count:1,slot:3}],
  };
  let bank:any[]=[{id:995,count:25},{id:1351,count:1}];
  let bankOpen=false;
  const ticks:(()=>void)[]=[];
  const s:any={
   name:'helper1',lifecycle:{domain:'practice'},client,tick:()=>0,
   onTick:(f:()=>void)=>{ticks.push(f);return()=>{};},
   ended:new Promise(()=>{}),
   sdk:{getState:()=>state,getSkillXp:(skill:string)=>skill==='Magic'?magic:0,getDialog:()=>({isOpen:false})},
   bankObservation:()=>bankOpen?{generation,items:bank,at:1}:null,
   bot:{openBank:async()=>{throw Error('bank must not open in skip-bank');},closeBank:async()=>({success:true})},
  };
  const open=spyOn(owner,'openBot').mockResolvedValue(s);
  const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
  const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,_start,_cap,options)=>{
   expect(options?.fromPack).toBe(true);
   expect(options?.retainPackId).toBe(1265);
   if(mode==='fallback-bank'){
    bankOpen=true;
    options?.onBank?.(s.bankObservation());
    generation++;
    bank=[{id:995,count:21},{id:1351,count:1}];
    for(const f of ticks)f();
    bankOpen=false;
   }else{
    state.inventory=state.inventory.map((i:any)=>i.id===995?{id:995,count:56}:i);
   }
   state.inventory=[...state.inventory,{id:221,count:1},{id:2146,count:1}];
   return {ok:true,ticks:1,pack:state.inventory,purchases:[{id:221,coins:3},{id:2132,coins:1}],...(mode==='skip-bank'?{fromPack:true as const}:{})};
  });
  const complete=spyOn(cookJobRuntime,'completeHetty').mockResolvedValue(async()=>{
   colour=0x00f800;client.varServ[101]=4;magic=8125;
   state.inventory=state.inventory.filter((i:any)=>![1957,221,2146].includes(i.id));
   return {ok:true as const,detail:'observed'};
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const walk=spyOn(walking,'walkPath').mockResolvedValue({ok:true,ticks:1,detail:'arrived'} as any);
  const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
  const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{
   Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});
   return {ok:true,ticks:1,detail:'arrived'} as any;
  });
  const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
  try{
   const res=await runQuestHettyJob('helper1',6000,undefined,'carry-pickaxe',true);
   if(mode==='missing-pickaxe'){
    expect(res.ok).toBe(false);
    expect(res.detail).toMatch(/gather did not retain the bronze pickaxe/);
   }else{
    expect(res.ok).toBe(true);
    expect(Object.values(res.checks!).every(Boolean)).toBe(true);
    expect(res.after?.equipment).toEqual([{id:552,count:1,slot:2},{id:1265,count:1,slot:3}]);
    if(mode==='skip-bank'){
     expect(res.after?.pack.find(i=>i.id===995)?.count).toBe(56);
     expect(res.after?.pack.find(i=>i.id===1438)?.count).toBe(1);
    }
   }
  }finally{for(const spy of [open,starter,gather,complete,walker,walk,plan,route,settle])spy.mockRestore();}
 }
});


test('routeEndKitchen ends a live pack-only job at the kitchen with no bank walk; a bank-observed job keeps the bank proof',()=>{
 expect(cookEndsAtKitchen({routeEndKitchen:true,fromPack:true,kitBank:false,bankEntry:false})).toBe(true);
 expect(cookEndsAtKitchen({routeEndKitchen:false,fromPack:true,kitBank:false,bankEntry:false})).toBe(false);
 // The gather opened a bank: the checks compare the bank, so the final bank pass stays.
 expect(cookEndsAtKitchen({routeEndKitchen:true,fromPack:true,kitBank:false,bankEntry:true})).toBe(false);
 expect(cookEndsAtKitchen({routeEndKitchen:true,fromPack:false,kitBank:false,bankEntry:false})).toBe(false);
 expect(cookEndsAtKitchen({routeEndKitchen:true,fromPack:true,kitBank:true,bankEntry:false})).toBe(false);
});

test('a live pack-only Cook job with routeEndKitchen hands in and ends at the kitchen without planning a bank trip',async()=>{
 for(const endKitchen of [true,false]){
  let colour=0xf80000,xp=0,opened=0;
  const client={ingame:true,varServ:{101:0},ifType:()=>({colour})};setEquipmentObserved(client,true);
  const state:any={player:{name:'helper1',hp:10,lifeId:0,respawnCount:0,level:0,worldX:3222,worldZ:3218},
   inventory:[{id:1925,count:1},{id:1931,count:1},{id:315,count:1}],equipment:[]};
  const s:any={name:'helper1',lifecycle:{domain:'live'},client,tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
   sdk:{getState:()=>state,getSkillXp:()=>xp,getDialog:()=>({isOpen:false})},
   bankObservation:()=>({generation:opened,items:[{id:995,count:25}],at:1}),
   bot:{openBank:async()=>{opened++;return{success:true};},closeBank:async()=>({success:true})}};
  const open=spyOn(owner,'openBot').mockResolvedValue(s);
  const starter=spyOn(cookJobRuntime,'leaveRuneStarter').mockResolvedValue(async()=>{});
  const gather=spyOn(cookJobRuntime,'gatherQuestItems').mockImplementation(async(_s,_key,_start,_cap,options)=>{
   expect(options?.fromPack).toBe(true);
   state.inventory=[{id:1944,count:1},{id:1927,count:1},{id:1933,count:1},{id:315,count:1}];
   return {ok:true,ticks:1,pack:state.inventory};
  });
  const complete=spyOn(cookJobRuntime,'completeCook').mockResolvedValue(async()=>{
   colour=0x00f800;client.varServ[101]=1;xp=7500;state.inventory=[{id:315,count:1}];
   Object.assign(state.player,{worldX:3208,worldZ:3214});
   return {ok:true as const,detail:'observed'};
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const walk=spyOn(walking,'walkPath').mockResolvedValue({ok:true,ticks:1,detail:'arrived'} as any);
  const planned:any[]=[];
  const plan=spyOn(cookJobRuntime,'planTrip').mockImplementation(async(_from,to)=>{planned.push(to);return {cost:1,legs:[{kind:'walk',to}]} as any;});
  const route=spyOn(cookJobRuntime,'walkRoute').mockImplementation(async(_s,legs:any)=>{Object.assign(state.player,{worldX:legs[0].to.x,worldZ:legs[0].to.z});return {ok:true,ticks:1,detail:'arrived'} as any;});
  const settle=spyOn(owner,'settle').mockImplementation(async(_sessions,_ok,_detail,options)=>{options?.log?.('LOGOUT logged-out');return true;});
  try{
   const result=await runQuestCookJob('helper1',2400,undefined,false,false,false,false,false,false,endKitchen);
   expect(result.ok).toBe(true);
   if(endKitchen){
    expect(planned).toEqual([]);expect(opened).toBe(0);
    expect(result.after?.position).toEqual({x:3208,z:3214,level:0});
    expect(result.checks).toMatchObject({quest:true,assets:true,ingredients:true,containers:true});
    expect(result.checks).not.toHaveProperty('bank');
   }else{
    // Without the option the job walks to the Draynor bank and opens it for the bank check.
    expect(planned).toEqual([{x:3092,z:3243,level:0}]);expect(opened).toBe(1);
    expect(result.checks).toMatchObject({bank:true});
   }
  }finally{for(const spy of [open,starter,gather,complete,walker,walk,plan,route,settle])spy.mockRestore();}
 }
});

test('the cook job takes the Lumbridge knife only from close by, with room and with none held', async () => {
    const { takesLumbridgeKnife } = await import('../src/quest/helpers');
    const coffin = { x: 3248, z: 3193, level: 0 };
    expect(takesLumbridgeKnife(true, coffin, [{ id: 1925 }])).toBe(true);
    expect(takesLumbridgeKnife(false, coffin, [])).toBe(false);
    expect(takesLumbridgeKnife(true, coffin, [{ id: 946 }])).toBe(false);
    expect(takesLumbridgeKnife(true, { x: 3092, z: 3243, level: 0 }, [])).toBe(false);
    expect(takesLumbridgeKnife(true, coffin, Array.from({ length: 25 }, (_, i) => ({ id: 2000 + i })))).toBe(false);
});

test('a cook job leaves Morytania before its first planned walk',async()=>{
 const at=(worldX:number,worldZ:number):any=>({tick:()=>0,sdk:{getState:()=>({player:{worldX,worldZ,level:0}})}});
 const leave=spyOn(cookJobRuntime,'leaveMorytania').mockResolvedValue({ok:true});
 try{
  // The gate of Fenkenstrain's castle, where the quest before Witch's Potion can end.
  await leaveMorytaniaFirst(at(3549,3552));
  expect(leave).toHaveBeenCalledTimes(1);
  await leaveMorytaniaFirst(at(3222,3218));
  expect(leave).toHaveBeenCalledTimes(1);
  leave.mockResolvedValue({ok:false,detail:'pipe east trapdoor'});
  await expect(leaveMorytaniaFirst(at(3549,3552))).rejects.toThrow('Morytania exit failed: pipe east trapdoor');
 }finally{leave.mockRestore();}
});

test('a fight with a bow may spend arrows, and no other worn item may change',()=>{
 const bow={id:841,count:1,slot:3},arrows=(count:number,id=884)=>({id,count,slot:13});
 const before=snapshot({equipment:[bow,arrows(6)]});
 for(const checks of [hettyJobChecks,cookJobChecks]){
  const worn=(equipment:CookJobSnapshot['equipment'])=>(checks as (b:CookJobSnapshot,a:CookJobSnapshot,p:any[])=>{equipment:boolean})(before,snapshot({equipment}),[]).equipment;
  expect(worn([bow,arrows(6)])).toBe(true);
  expect(worn([bow,arrows(4)])).toBe(true); // two shots at the rat: hosted run 51786872084, seed 7
  expect(worn([bow])).toBe(true);
  expect(worn([bow,arrows(7)])).toBe(false);
  expect(worn([bow,arrows(6,886)])).toBe(false);
  expect(worn([arrows(6)])).toBe(false);
 }
 expect(hettyJobChecks(snapshot(),snapshot({equipment:[arrows(1)]}),[]).equipment).toBe(false);
});

test('a bow with no arrow left may go into the pack, and the arrows of the pack may go into the quiver',()=>{
 const bow={id:841,count:1,slot:3},held={id:841,count:1},arrows=(count:number)=>({id:884,count}),quiver=(count:number)=>({...arrows(count),slot:13});
 for(const checks of [hettyJobChecks,cookJobChecks]){
  const kept=(before:Partial<CookJobSnapshot>,after:Partial<CookJobSnapshot>)=>{
   const r=(checks as (b:CookJobSnapshot,a:CookJobSnapshot,p:any[])=>{equipment:boolean;assets:boolean})(snapshot({pack:[],...before}),snapshot({pack:[],...after}),[]);
   return r.equipment&&r.assets;
  };
  expect(kept({equipment:[bow]},{pack:[held]})).toBe(true);
  expect(kept({equipment:[bow,quiver(1)]},{pack:[held]})).toBe(true);
  expect(kept({equipment:[bow],pack:[arrows(5)]},{equipment:[bow,quiver(3)]})).toBe(true);
  expect(kept({equipment:[bow,quiver(1)],pack:[arrows(5)]},{equipment:[bow,quiver(5)]})).toBe(true);
  expect(kept({equipment:[bow],pack:[arrows(2)]},{pack:[held]})).toBe(true);
  expect(kept({equipment:[bow]},{})).toBe(false); // the bow is gone
  expect(kept({equipment:[bow],pack:[arrows(5)]},{equipment:[bow,quiver(6)]})).toBe(false);
  expect(kept({equipment:[bow,quiver(6)]},{pack:[held],equipment:[quiver(6)]})).toBe(false);
  expect(kept({equipment:[{...bow,id:1265}]},{pack:[{id:1265,count:1}]})).toBe(false); // no bow
 }
});

test('a new account that a rat hit once starts the Cook and Hetty; a hurt strong account does not',()=>{
 expect([10,12,20,40,99].map(questEntryHitpoints)).toEqual([5,6,10,10,10]);
 expect(questEntryHitpoints(undefined)).toBe(10);
 const source=readFileSync(new URL('../src/quest/cook-job.ts',import.meta.url),'utf8');
 expect(source).toContain('if (p.hp < least || p.isDead)');expect(source).toContain('if (entry.hp < least)');expect(source).not.toMatch(/hp < 10\b/);
});
