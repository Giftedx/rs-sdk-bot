import {expect,test,spyOn} from 'bun:test';
import { installIronmanGroundGate, PUBLIC_GROUND_DECODER_FLAG, REVEAL_LEDGER_FLAG } from '../../core/src/ironman-ground-gate';
import { ownKillLootGuardOf } from '../../core/src/loot';
import * as sessionOwner from '../../core/src/bot';
import * as walking from '../../core/src/walk';
import * as routePlan from '../../core/src/route-plan';
import {canGatherHettyFromPack,itemRecipe,itemEntry,itemSaveChecks,runQuestItemsOrder,gatherQuestItems,operateQuestHopper,probeQuestFlourBin,cookHettyMeat,openHettyFoodShop,questItemsRuntime,refusedBeforeWalking} from '../src/quest/items-order';
test('only plan refusals before the first step let the bank walk fall back to the corridor',()=>{
 for(const m of ['route: no funded HP-safe route 3248,3193 -> 3092,3243','route: unsupported route 3166,3306 -> 3092,3243','Hetty route unfunded'])expect(refusedBeforeWalking(Error(m))).toBe(true);
 for(const m of ['route: leg timeout','walk: budget 100 ticks at 3150,3260','quest items stopped/deadline','unexpected walking coin delta'])expect(refusedBeforeWalking(Error(m))).toBe(false);
});
export const fixture=(pack:{id:number;count:number}[]=[],bank:{id:number;count:number}[]=[],vars:Record<number,number>={})=>({version:9,position:{x:3092,z:3247,level:0},skills:[{index:3,level:10,rawExperience:11540,xp:1154}],vars,
 inventories:{93:pack.map((i,slot)=>({...i,slot})),95:bank.map((i,slot)=>({...i,slot}))}});
const kit=[{id:1925,count:1},{id:1931,count:1}],products=[{id:1944,count:1},{id:1927,count:1},{id:1933,count:1}];
function foodShopFixture(x=3010,reachable=false){
 const npc={id:557,index:42,name:'Wydin',x,z:3204,reachable,optionsWithIndex:[{text:'Trade',opIndex:3}]};
 const state={player:{worldX:3015,worldZ:3206,level:0},nearbyNpcs:[npc],shop:{isOpen:false}};
 const actions:number[][]=[];
 const s:any={sdk:{getState:()=>state,getDialog:()=>({isOpen:false}),sendInteractNpc:async(...args:number[])=>{
  actions.push(args);state.shop.isOpen=true;return {success:true};
 }},bot:{openShop:()=>{throw Error('automatic door walk forbidden');}}};
 const observe=async(pred:()=>boolean,label:string,ticks?:number)=>{expect(ticks).toBe(label==='Hetty food shop open'?8:24);if(!pred())throw Error(`${label}: effect unobserved`);};
 return {s,npc,state,actions,observe};
}
test('Hetty refuses the closed employee-room boundary without dispatching Trade or walking',async()=>{
 const f=foodShopFixture();
 await expect(openHettyFoodShop(f.s,f.observe,()=>{})).rejects.toThrow('Hetty public Wydin');
 expect(f.actions).toEqual([]);expect(f.state.shop.isOpen).toBe(false);
});
test('Hetty waits for the observed reachable public keeper and sends its actual Trade option',async()=>{
 const f=foodShopFixture();
 await openHettyFoodShop(f.s,async(pred,label,ticks)=>{
  if(label==='Hetty public Wydin'){expect(pred()).toBe(false);f.npc.x=3014;f.npc.reachable=true;}
  await f.observe(pred,label,ticks);
 },()=>{});
 expect(f.actions).toEqual([[42,3]]);expect(f.state.shop.isOpen).toBe(true);
});
test('Hetty trades with the reachable public keeper at 3012,3206',async()=>{
 const f=foodShopFixture(3012,true);f.npc.z=3206;
 await openHettyFoodShop(f.s,f.observe,()=>{});
 expect(f.actions).toEqual([[42,3]]);expect(f.state.shop.isOpen).toBe(true);
});
test('Hetty never treats a dispatch acknowledgement as an open shop or acts after stop',async()=>{
 const f=foodShopFixture(3014,true);
 let sent=0;
 f.s.sdk.sendInteractNpc=async()=>{sent++;return {success:true};};
 await expect(openHettyFoodShop(f.s,f.observe,()=>{})).rejects.toThrow('Hetty food shop open');
 expect(sent).toBe(3);
 await expect(openHettyFoodShop(f.s,f.observe,()=>{throw Error('stopped');})).rejects.toThrow('stopped');
 expect(sent).toBe(3);
 expect(f.actions).toEqual([]);
});
test('Hetty sends Trade again at the keeper\'s current tile when the first one stalls',async()=>{
 const f=foodShopFixture(3016,true);
 const sentTo:number[][]=[];
 f.s.sdk.sendInteractNpc=async(index:number,op:number)=>{sentTo.push([index,op,f.npc.x]);if(sentTo.length===2)f.state.shop.isOpen=true;f.npc.x=3014;return {success:true};};
 await openHettyFoodShop(f.s,f.observe,()=>{});
 expect(sentTo).toEqual([[42,3,3016],[42,3,3014]]);
 expect(f.state.shop.isOpen).toBe(true);
});
test('Hetty recipe reuses owned ingredients and needs no Cook containers',()=>{
 expect(itemRecipe('hetty').items).toEqual([1957,221,2146]);
 expect(itemEntry('hetty',fixture([], [{id:995,count:25}]))).toBeNull();
 expect(itemEntry('hetty',fixture([],[],{67:3}))).toBe('quest already complete');
});
test('meat conversion needs actual debit and credit; owned burnt meat does no work',async()=>{
 for(const mode of ['raw-cooked','raw-burnt','cooked','burnt','no-effect']){
  const state:any={inventory:[{id:mode==='cooked'?2142:mode==='burnt'?2146:2132,count:1}]};
  const actions:number[]=[];
  const s:any={sdk:{getState:()=>state,findNearbyLoc:()=>({id:2728,x:2970,z:3209})},bot:{useItemOnLoc:async(item:any)=>{
   actions.push(item.id);if(mode!=='no-effect')state.inventory=[{id:item.id===2142||mode==='raw-burnt'?2146:2142,count:1}];return {success:true};
  }}};
  const observe=async(pred:()=>boolean,label:string)=>{if(!pred())throw Error(label+': effect unobserved');};
  if(mode==='no-effect'){await expect(cookHettyMeat(s,observe)).rejects.toThrow('effect unobserved');continue;}
  const transitions=await cookHettyMeat(s,observe);
  expect(state.inventory).toEqual([{id:2146,count:1}]);
  expect(actions.length).toBe(mode==='burnt'?0:mode==='raw-cooked'?2:1);
  expect(transitions.length).toBe(actions.length);
 }
});
test('Hetty acquisition saved check includes costs, owned tail and retained stock',()=>{
 const b=fixture([{id:1277,count:1}],[{id:995,count:25},{id:300,count:1}]);
 const a=fixture([{id:1957,count:1},{id:221,count:1},{id:2146,count:1},{id:300,count:1}],[{id:1277,count:1},{id:995,count:21}]);
 expect(Object.values(itemSaveChecks('hetty',b,a)).every(Boolean)).toBe(true);
 expect(itemSaveChecks('hetty',b,fixture(a.inventories[93],[])).assets).toBe(false);
});
test('entry keeps missing containers, complete quests and duplicate orders explicit',()=>{
 expect(itemEntry('cook',fixture([],kit))).toBeNull();
 expect(itemEntry('cook',fixture([],kit.slice(1)))).toBe('missing container 1925');
 expect(itemEntry('cook',fixture(products,kit))).toBe('items already in pack');
 expect(itemEntry('cook',fixture([],kit,{29:2}))).toBe('quest already complete');
 expect(itemEntry('cook',fixture([{id:1944,count:2}],kit))).toBeNull();
 expect(()=>itemRecipe('constructor')).toThrow('unknown quest');
});
test('saved pack checks require conversion, exact pack and all unrelated assets',()=>{
 const before=fixture([{id:1351,count:1}],kit),after=fixture(products,[{id:1351,count:1}]);
 expect(Object.values(itemSaveChecks('cook',before,after)).every(Boolean)).toBe(true);
 expect(itemSaveChecks('cook',before,fixture(products,[...kit,{id:1351,count:1}])).containers).toBe(false);
 expect(itemSaveChecks('cook',before,fixture(products,[])).assets).toBe(false);
 expect(itemSaveChecks('cook',before,fixture([...products,{id:1944,count:1}],[{id:1351,count:1}])).pack).toBe(false);
 expect(itemSaveChecks('cook',before,fixture(products,[{id:1351,count:1}],{29:2})).quest).toBe(false);
 expect(itemSaveChecks('cook',before,fixture(products,[{id:1351,count:1},{id:995,count:1}])).assets).toBe(false);
});
test('save requirement and invalid budgets refuse without session access',async()=>{
 expect(await runQuestItemsOrder('nobody1','cook',{cap:10})).toMatchObject({ok:false,login:false});
 await expect(runQuestItemsOrder('nobody1','cook',{cap:NaN})).rejects.toThrow('CAP');
});
test('unknown entry waits to its deadline, propagates failure and leaves cleanup to caller',async()=>{
 let tick=0,off=false;
 const listeners=new Set<()=>void>();
 const s:any={client:{},sdk:{getState:()=>({inventory:[],player:{level:0}})},tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>{off=true;listeners.delete(cb);};},ended:new Promise(()=>{})};
 const work=gatherQuestItems(s,'cook',fixture([],kit),3);
 for(let i=0;i<4;i++){tick++;for(const cb of [...listeners])cb();await Promise.resolve();}
 await expect(work).rejects.toThrow('entry state: effect unobserved');expect(off).toBe(true);
});

function millFixture(){
 let ready=false,controls=0;
 const listeners=new Set<()=>void>();
 const state:any={player:{level:2,worldX:3166,worldZ:3304},inventory:[{id:1947,count:1}],gameMessages:[{text:'old message',tick:10,observationId:1}]};
 const publish=(text:string,observationId:number)=>{state.gameMessages=[{text,tick:10,observationId}];for(const cb of listeners)cb();};
 const s:any={sdk:{getState:()=>state,findNearbyLoc:(name:RegExp)=>({id:name.test('Hopper')?1:2,x:3166,z:3304})},
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  bot:{useItemOnLoc:async()=>{state.inventory=[];return{success:true};},interactLoc:async()=>{
   controls++;expect(ready).toBe(true);
   publish('You operate the hopper. The grain slides down the chute.',3);
   // The message need not remain in the current snapshot until the action returns.
   state.gameMessages=[];return{success:true};
  }}};
 const observe=async(pred:()=>boolean,label:string)=>{
  if(label==='hopper fill complete'){
   expect(controls).toBe(0);expect(pred()).toBe(false);
   ready=true;publish('You put the grain in the hopper.',2);
  }
  if(!pred())throw Error(label+': effect unobserved');
 };
 return{s,state,publish,observe,listeners,setReady:()=>{ready=true;},controls:()=>controls};
}
test('mill waits past early grain debit and latches same-tick publication effects',async()=>{
 const m=millFixture();await operateQuestHopper(m.s,true,m.observe);
 expect(m.controls()).toBe(1);expect(m.listeners.size).toBe(0);
});
test('SDK success and grain debit alone cannot advance to hopper controls',async()=>{
 const m=millFixture();
 await expect(operateQuestHopper(m.s,true,async(pred,label)=>{if(!pred())throw Error(label+': effect unobserved');})).rejects.toThrow('hopper fill complete');
 expect(m.controls()).toBe(0);expect(m.listeners.size).toBe(0);
});
test('saved full hopper resumes without grain and rejects stale operation messages',async()=>{
 const m=millFixture();m.state.inventory=[];m.setReady();
 m.state.gameMessages=[{text:'You operate the hopper. The grain slides down the chute.',tick:10,observationId:1}];
 m.s.bot.interactLoc=async()=>({success:true});
 await expect(operateQuestHopper(m.s,false,m.observe)).rejects.toThrow('hopper operation');
 expect(m.listeners.size).toBe(0);
});
test('saved full hopper can operate without repeating the grain debit',async()=>{
 const m=millFixture();m.state.inventory=[];m.setReady();
 m.s.bot.useItemOnLoc=async()=>{throw Error('must not fill twice');};
 await operateQuestHopper(m.s,false,m.observe);
 expect(m.controls()).toBe(1);expect(m.listeners.size).toBe(0);
});
test('controls refusal remains failure with its target and reason retained',async()=>{
 const m=millFixture();m.state.inventory=[];
 m.s.bot.interactLoc=async()=>({success:false,reason:'cant_reach'});
 await expect(operateQuestHopper(m.s,false,m.observe)).rejects.toThrow('hopper operation');
 expect(m.listeners.size).toBe(0);
});

test('live filled-hopper recovery keeps the extra grain and operates the owned contents',async()=>{
 const m=millFixture();m.setReady();
 m.s.bot.useItemOnLoc=async()=>{m.publish('There is already grain in the hopper.',2);return {success:true};};
 await operateQuestHopper(m.s,true,async(pred,label)=>{if(!pred())throw Error(label);});
 expect(m.state.inventory).toEqual([{id:1947,count:1}]);expect(m.controls()).toBe(1);expect(m.listeners.size).toBe(0);
});

test('live bin probe requires a new empty message or an observed flour item',async()=>{
 const m=millFixture();m.state.inventory=[{id:1931,count:1}];
 m.state.gameMessages=[{text:'The flour bin is already empty.',tick:10,observationId:1}];
 m.s.sdk.sendInteractLoc=async()=>({success:true});
 const observe=async(pred:()=>boolean,label:string)=>{if(!pred())throw Error(label);};
 await expect(probeQuestFlourBin(m.s,observe)).rejects.toThrow('flour bin probe');
 m.s.sdk.sendInteractLoc=async()=>{m.publish('The flour bin is already empty.',2);m.state.gameMessages=[];return{success:true};};
 await probeQuestFlourBin(m.s,observe);expect(m.listeners.size).toBe(0);
 m.s.sdk.sendInteractLoc=async()=>{m.state.inventory=[{id:1933,count:1}];return{success:true};};
 await probeQuestFlourBin(m.s,observe);expect(m.listeners.size).toBe(0);
});
test('Hetty after Troll Romance targets the Draynor booth directly and refuses a failed descent',async()=>{
 const start={level:1,worldX:2827,worldZ:10065,hp:87};
 const state={inventory:[{id:563,count:2}],player:{...start}};
 const s:any={client:{ingame:true,ifType:()=>({colour:0xf80000})},sdk:{getState:()=>state},tick:()=>0,
  onTick:()=>()=>{},ended:new Promise(()=>{}),bot:{openBank:async()=>({success:false})}};
 const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:99},coins:0,unlocks:['complete:troll_quest']} as any);
 const world=spyOn(sessionOwner,'getWorld').mockResolvedValue({} as any);
 const go=spyOn(walking,'goTo').mockImplementation(async(_s,_world,to)=>{
  Object.assign(state.player,{worldX:to.x,worldZ:to.z,level:to.level});
  return {ok:true,ticks:1} as any;
 });
 const plan=spyOn(routePlan,'planTripOffThread').mockResolvedValue(null);
 try{
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('bank refused');
  expect(go.mock.calls.map(c=>c[2])).toEqual([{x:3092,z:3245,level:0}]);
  state.player={...start};
  go.mockResolvedValue({ok:false,detail:'no funded HP-safe route',ticks:1} as any);
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('no funded HP-safe route');
  expect(go).toHaveBeenCalledTimes(2);
  expect(plan).not.toHaveBeenCalled();
 }finally{account.mockRestore();world.mockRestore();go.mockRestore();plan.mockRestore();}
});

test('funded HP10 western entry takes the two bounded fares before its first bank',async()=>{
 const state:any={inventory:[{id:995,count:80},{id:1933,count:3}],player:{level:0,worldX:2863,worldZ:3428,hp:10}};
 const s:any={client:{ingame:true,ifType:()=>({colour:0xf80000})},sdk:{getState:()=>state},tick:()=>0,
  onTick:()=>()=>{},ended:new Promise(()=>{}),bot:{openBank:async()=>({success:false})}};
 const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:10},coins:80,varps:{},items:[],worn:[],unlocks:[],questStages:{}} as any);
 const boat=(id:string,to:any)=>({kind:'travel',to,travel:{id,coins:30,kind:'boat',run:{how:'npc',deck:true}}});
 const legs:any[]=[{kind:'walk',to:{x:2679,z:3275,level:0}},
  boat('npc:captain_barnaby:brimhaven@2679,3275',{x:2772,z:3230,level:0}),
  {kind:'walk',to:{x:2953,z:3147,level:0}},
  boat('npc:customs_officer:port-sarim@2953,3147',{x:3029,z:3216,level:0}),
  {kind:'walk',to:{x:3092,z:3243,level:0}}];
 const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async()=>({cost:760,legs}) as any);
 const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls,opts)=>{
  const l:any=ls[0];if(l.kind==='travel'){expect(opts?.maxRetriesPerLeg).toBe(1);state.inventory[0].count-=30;}
  state.player={...state.player,worldX:l.to.x,worldZ:l.to.z};return {ok:true,ticks:1} as any;
 });
 const path=spyOn(walking,'walkPath');
 try{
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('bank refused');
  expect(plan.mock.calls[0]!.slice(0,2)).toEqual([{x:2863,z:3428,level:0},{x:3092,z:3243,level:0}]);
  expect(plan.mock.calls[0]![2]).toMatchObject({coins:60,skills:{hitpoints:10}});
  expect(state.inventory).toEqual([{id:995,count:20},{id:1933,count:3}]);
  expect(route).toHaveBeenCalledTimes(5);expect(path).not.toHaveBeenCalled();
  state.player={level:0,worldX:2863,worldZ:3428,hp:10};state.inventory[0].count=80;route.mockClear();
  legs.splice(0,legs.length,{kind:'walk',to:{x:3030,z:3217,level:1}});
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('unsupported route');
  plan.mockImplementation(async()=>null);
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('no funded HP-safe route');
  expect(route).not.toHaveBeenCalled();expect(path).not.toHaveBeenCalled();
 }finally{account.mockRestore();plan.mockRestore();route.mockRestore();path.mockRestore();}
});

test('Hetty walks past the teleport that the runes of the pack put into a plan',async()=>{
 // Live runes of Haggisnt, from Barbarian Village to the beef of Lumbridge: the planner took the Lumbridge Teleport and the row stopped.
 const state:any={inventory:[{id:329,count:1},{id:563,count:5},{id:556,count:90},{id:557,count:19}],player:{level:0,worldX:3151,worldZ:3411,hp:99}};
 const s:any={client:{ingame:true,ifType:()=>({colour:0xf80000})},sdk:{getState:()=>state},tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),bot:{openBank:async()=>({success:false})}};
 const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:99,magic:99},varps:{},questStages:{},items:['lawrune','airrune','earthrune','ring_of_dueling_8'],counts:{lawrune:5,airrune:90,earthrune:19},unlocks:[]} as any);
 const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to,a)=>({
  cost:53,legs:a.counts?.lawrune||a.items.some(i=>i==='lawrune'||i.startsWith('ring_of_dueling'))?[{kind:'travel',travel:{kind:'spell',coins:0},to}]:[{kind:'walk',to}],
 }) as any);
 const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls)=>{
  state.player={...state.player,worldX:ls[0]!.to.x,worldZ:ls[0]!.to.z};return {ok:true,ticks:1} as any;
 });
 try{
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('bank refused');
  expect(route).toHaveBeenCalledTimes(1);
 }finally{account.mockRestore();plan.mockRestore();route.mockRestore();}
});

test('Hetty casts a teleport that the pack pays when it saves more than the runes cost',async()=>{
 const kept:any[]=[];
 const run=async(saves:number,reserve?:string)=>{
  const state:any={inventory:[{id:563,count:2},{id:556,count:9},{id:557,count:3}],player:{level:0,worldX:3151,worldZ:3411,hp:99}};
  let magic=1000;
  const s:any={client:{ingame:true,ifType:()=>({colour:0xf80000})},sdk:{getState:()=>state,getSkillXp:()=>magic},tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),bot:{openBank:async()=>({success:false})}};
  const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:99,magic:99},varps:{},questStages:{},items:['lawrune','airrune','earthrune'],counts:{lawrune:2,airrune:9,earthrune:3},unlocks:[]} as any);
  const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to,a)=>(a.counts?.lawrune
   ?{cost:197-saves,legs:[{kind:'travel',travel:{id:'spell',kind:'spell',coins:0},to}]}:{cost:197,legs:[{kind:'walk',to}]}) as any);
  const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls,o)=>{
   const leg=ls[0]!;kept.push(o?.reserveCounts);state.player={...state.player,worldX:leg.to.x,worldZ:leg.to.z};
   if(leg.kind==='travel'){state.inventory=[{id:563,count:1},{id:556,count:6},{id:557,count:2}];magic+=410;}
   return {ok:true,ticks:1} as any;
  });
  const debits:any[]=[];kept.length=0;
  if(reserve)process.env.WALK_RESERVE_COUNTS=reserve;
  try{await expect(gatherQuestItems(s,'hetty',null,6000,{onCast:d=>debits.push(d)})).rejects.toThrow('bank refused');}
  finally{delete process.env.WALK_RESERVE_COUNTS;account.mockRestore();plan.mockRestore();route.mockRestore();}
  return debits;
 };
 expect(await run(144)).toEqual([{runes:{556:3,557:1,563:1},magicXp:410}]);
 // A law rune is worth about 20 ticks, and the laws of a later row stay.
 expect(await run(19)).toEqual([]);
 expect(await run(144,'lawrune:2')).toEqual([]);
 // The cast knows the reserve too, so a staff in the pack replaces the kept air runes.
 expect(await run(144,'airrune:3')).toHaveLength(1);
 expect(kept).toEqual([{airrune:3}]);
});

test('Hetty from Seers replans the glider route before moving and checks the replacement legs',async()=>{
 const state:any={inventory:[{id:329,count:1}],player:{level:0,worldX:2724,worldZ:3493,hp:99}};
 const s:any={client:{ingame:true,ifType:()=>({colour:0xf80000})},sdk:{getState:()=>state},tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),bot:{openBank:async()=>({success:false})}};
 const actor={skills:{hitpoints:99},varps:{grandtree:160},questStages:{grandtree:160},items:[],unlocks:['grandtree-glider','complete:grandtree','complete:tree']};
 const account=spyOn(sessionOwner,'accountOf').mockReturnValue(actor);
 const bad={kind:'travel',travel:{kind:'glider',coins:0},to:{x:2464,z:3501,level:3}};
 let blocked=true;
 const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to,a)=>({
  cost:608,legs:to.x===3092 && (blocked||_from.x===2724)?[bad]:[{kind:'walk',to}],
 }) as any);
 const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls)=>{
  state.player={...state.player,worldX:ls[0]!.to.x,worldZ:ls[0]!.to.z};return {ok:true,ticks:1} as any;
 });
 try{
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('unsupported route');
  expect(route).not.toHaveBeenCalled();
  blocked=false;
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('bank refused');
  expect(route).toHaveBeenCalledTimes(2);
  expect(plan.mock.calls[4]![1]).toEqual({x:2894,z:3430,level:0});
  expect(plan.mock.calls[5]![2]).toEqual({...actor,coins:0,counts:{lawrune:0}});
  // The unlocked portal and Camelot teleports fail Hetty's travel contract even with the runes in the pack.
  const packed={...actor,items:['lawrune','airrune'],counts:{lawrune:2,airrune:10}};
  account.mockReturnValue(packed);
  const start={x:2618,z:3332,level:0}, seers={x:2724,z:3493,level:0};
  const taverley={x:2894,z:3430,level:0}, bank={x:3092,z:3243,level:0};
  state.player={level:0,worldX:start.x,worldZ:start.z,hp:99};
  route.mockClear();
  plan.mockClear();
  blocked=true;
  plan.mockImplementation(async(from,to,a)=>({
   cost:300,legs:from.x===start.x && to.x===bank.x
    ? [{kind:'travel',travel:{kind:'loc',coins:0},to}]
    : a.items.includes('lawrune') || a.counts?.lawrune ? [{kind:'travel',travel:{kind:'spell',coins:0},to}]
    : (from.x===start.x && to.x===taverley.x || blocked && to.x===bank.x) ? [bad] : [{kind:'walk',to}],
  }) as any);
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('unsupported route');
  expect(route).not.toHaveBeenCalled();
  blocked=false;
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('bank refused');
  expect(route.mock.calls.map(([,legs])=>legs[0]!.to)).toEqual([seers,taverley,bank]);
  expect(plan.mock.calls.every(([, ,a])=>a.coins===0 && a.skills.hitpoints===99)).toBe(true);
  expect(packed.counts).toEqual({lawrune:2,airrune:10});
  expect(packed.items).toEqual(['lawrune','airrune']);
  expect(actor.questStages.grandtree).toBe(160);
  expect(actor.varps.grandtree).toBe(160);
 }finally{account.mockRestore();plan.mockRestore();route.mockRestore();}
});

test('Hetty allows zero-coin ground shortcut legs on level 0 without recording a travel debit',async()=>{
 const state:any={inventory:[{id:995,count:4}],player:{level:0,worldX:2945,worldZ:3368,hp:50}};
 const s:any={client:{ingame:true,ifType:()=>({colour:0xf80000})},sdk:{getState:()=>state},tick:()=>0,
  onTick:()=>()=>{},ended:new Promise(()=>{}),bot:{openBank:async()=>({success:false})}};
 const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:50,agility:56},coins:0,varps:{},items:[],worn:[],unlocks:[],questStages:{}} as any);
 const legs:any[]=[
  {kind:'walk',to:{x:3042,z:3305,level:0}},
  {kind:'travel',to:{x:3045,z:3305,level:0},travel:{id:'loc:fullstyle@3043,3305,0>3045,3305',coins:0,kind:'shortcut',needs:[],runes:[],run:{how:'loc',loc:'fullstyle',op:1,option:null,id:993,at:{x:3043,z:3305,level:0}},cost:6}},
  {kind:'walk',to:{x:3092,z:3243,level:0}},
 ];
 const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async()=>({cost:217,legs}) as any);
 const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls)=>{
  const l:any=ls[0];state.player={...state.player,worldX:l.to.x,worldZ:l.to.z};return {ok:true,ticks:1} as any;
 });
 try{
  await expect(gatherQuestItems(s,'hetty',null,6000)).rejects.toThrow('bank refused');
  expect(route).toHaveBeenCalledTimes(3);
  expect(state.inventory).toEqual([{id:995,count:4}]);
 }finally{account.mockRestore();plan.mockRestore();route.mockRestore();}
});

test('failed gather stays failed even when cleanup and the saved pack would pass',async()=>{
 const s:any={client:{},sdk:{getState:()=>({inventory:[],player:{level:0}})},tick:()=>0,
  onTick:()=>()=>{},ended:Promise.resolve({reason:'logged-out'})};
 const open=spyOn(sessionOwner,'openBot').mockResolvedValue(s);
 const read=spyOn(questItemsRuntime,'read').mockReturnValue(fixture([],kit));
 const saved=spyOn(questItemsRuntime,'wait').mockResolvedValue({matched:true,save:fixture(products,[]),first:undefined,reads:1,lastError:''});
 const settle=spyOn(sessionOwner,'settle').mockImplementation(async(_sessions,ok,_detail,options)=>{
  expect(ok).toBe(false);options?.log?.('LOGOUT logged-out');return true;
 });
 try{
  const result=await runQuestItemsOrder('nobody1','cook',{save:import.meta.path,cap:3});
  expect(result).toMatchObject({ok:false,logout:true});
  expect(settle).toHaveBeenCalledTimes(1);expect(saved).not.toHaveBeenCalled();
 }finally{open.mockRestore();read.mockRestore();saved.mockRestore();settle.mockRestore();}
});

test('Cook pack gather uses Egg #2 direct pickup, South wheat, freshBinEmpty skip, floor-2 3165,3307, direct cow and flour bin sendInteractLoc',async()=>{
 let tick=0;
 const listeners=new Set<()=>void>();
 const visited:string[]=[];
 const directOps:any[]=[];
 const locOps:[number,number,number,number][]=[];
 const npcUses:[number,number][]=[];
 const state:any={
  player:{level:0,worldX:3222,worldZ:3222,hp:10},
  inventory:[{id:1925,count:1,slot:0},{id:1931,count:1,slot:1}],
  nearbyNpcs:[{id:81,index:9,name:'Cow',x:3255,z:3263,reachable:true}],
  nearbyLocs:[
   {id:313,x:3162,z:3291,name:'Wheat'},
   {id:2714,x:3166,z:3307,name:'Hopper'},
   {id:2718,x:3166,z:3305,name:'Hopper controls'},
   {id:1781,x:3166,z:3307,name:'Flour bin'},
  ],
  groundItems:[{id:1944,x:3229,z:3299,name:'Egg'}],
  gameMessages:[],
 };
 const publish=(text:string)=>{tick++;state.gameMessages=[{text,tick,observationId:tick}];for(const cb of listeners)cb();};
 const s:any={
  client:{ingame:true,ifType:()=>({colour:0xf80000})},
  tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  ended:new Promise(()=>{}),
  direct:async(action:any)=>{
   directOps.push(action);
   if(action.type==='pickupItem'&&action.itemId===1944){state.inventory.push({id:1944,count:1,slot:2});state.groundItems=[];}
   return {success:true};
  },
  sdk:{
   getState:()=>state,
   scanFindGroundItem:async()=>state.groundItems[0]??null,
   findGroundItem:()=>state.groundItems[0]??null,
   findNearbyLoc:(re:RegExp)=>state.nearbyLocs.find((l:any)=>re.test(l.name))??null,
   sendUseItemOnNpc:async(slot:number,idx:number)=>{
    npcUses.push([slot,idx]);
    state.inventory=state.inventory.map((i:any)=>i.id===1925?{id:1927,count:1,slot:i.slot}:i);
    return {success:true};
   },
   sendInteractLoc:async(x:number,z:number,id:number,op:number)=>{
    locOps.push([x,z,id,op]);
    if(id===313)state.inventory.push({id:1947,count:1,slot:3});
    if(id===1781)state.inventory=state.inventory.map((i:any)=>i.id===1931?{id:1933,count:1,slot:i.slot}:i);
    return {success:true};
   },
  },
  bot:{
   useItemOnNpc:async()=>{throw Error('direct sendUseItemOnNpc expected for reachable cow');},
   pickupItem:async()=>{throw Error('direct pickupItem expected for egg');},
   useItemOnLoc:async()=>{state.inventory=state.inventory.filter((i:any)=>i.id!==1947);publish('You put the grain in the hopper.');return {success:true};},
   interactLoc:async(loc:any)=>{
    if(loc.id===1781)throw Error('direct sendInteractLoc expected for flour bin');
    publish('You operate the hopper. The grain slides down the chute.');
    return {success:true};
   },
  },
 };
 const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:10},coins:0,varps:{},items:[],worn:[],unlocks:[],questStages:{}} as any);
 const world=spyOn(sessionOwner,'getWorld').mockResolvedValue({} as any);
 const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
 const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls:any)=>{
  const to=ls[0].to;visited.push(`${to.x},${to.z},${to.level}`);
  Object.assign(state.player,{worldX:to.x,worldZ:to.z,level:to.level});return {ok:true,ticks:1} as any;
 });
 const go=spyOn(walking,'goTo').mockImplementation(async(_s,_w,to:any)=>{
  visited.push(`${to.x},${to.z},${to.level}`);
  Object.assign(state.player,{worldX:to.x,worldZ:to.z,level:to.level});return {ok:true,ticks:1} as any;
 });
 const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
 const path=spyOn(walking,'walkPath').mockImplementation(async(_w,pts:any)=>{
  const to=pts.at(-1);visited.push(`${to.x},${to.z},${state.player.level}`);
  Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
 });
 const flags = globalThis as Record<string, unknown>;
 const decoder = flags[PUBLIC_GROUND_DECODER_FLAG], ledger = flags[REVEAL_LEDGER_FLAG];
 try{
  flags[PUBLIC_GROUND_DECODER_FLAG] = flags[REVEAL_LEDGER_FLAG] = true;
  installIronmanGroundGate(s.client,{account:'practice',log:()=>{}});
  const res=await gatherQuestItems(s,'cook',null,2000,{fromPack:true,stayAtFarm:true,freshBinEmpty:true});
  expect(ownKillLootGuardOf(s)).toBeDefined();
  expect(res.ok).toBe(true);
  expect(npcUses).toEqual([[0,9]]);
  expect(directOps).toEqual([{type:'pickupItem',x:3229,z:3299,itemId:1944,reason:'SDK'}]);
  expect(locOps).toEqual([[3162,3291,313,2],[3166,3307,1781,1]]);
  // Probe tile 3166,3304,0 is skipped; floor 2 lands at 3165,3307,2 and floor 0 returns to 3165,3307,0.
  expect(visited).toEqual(['3255,3263,0','3229,3299,0','3162,3293,0','3165,3307,2','3165,3307,0']);
 }finally{
  flags[PUBLIC_GROUND_DECODER_FLAG] = decoder;
  flags[REVEAL_LEDGER_FLAG] = ledger;
  for(const spy of [account,world,plan,route,go,walker,path])spy.mockRestore();
 }
});

test('Hetty retains carried pickaxe and single onion, withdraws the coins for the last eye on the shelf with instant clicks, opens Betty directly, closes non-blocking, and walks inside range 2969,3209',async()=>{
 // Betty's shelf is thin: the server asks 5 while the client shows 3. The third account has too few coins, and the server refuses.
 for(const {onionCount,banked} of [{onionCount:1,banked:25},{onionCount:2,banked:25},{onionCount:1,banked:3}]){
  const poor=banked<11;
  let generation=1,closeModals=0,closeShops=0;
  const visited:string[]=[],directCalls:any[]=[],npcInteracts:number[][]=[];
  const bankItems=[{slot:0,id:995,count:banked}];
  const state:any={
   player:{level:0,worldX:3092,worldZ:3243,hp:10},
   inventory:[
    {slot:0,id:1265,count:1},
    ...(onionCount===1?[{slot:1,id:1957,count:1}]:[{slot:1,id:1957,count:1},{slot:2,id:1957,count:1}]),
    {slot:3,id:1351,count:1},
   ],
   bank:{isOpen:false,noteMode:false,items:bankItems},
   shop:{isOpen:false,shopItems:[]},
   nearbyNpcs:[
    {id:583,index:21,name:'Betty',x:3012,z:3259,reachable:true,optionsWithIndex:[{text:'Trade',opIndex:3}]},
    {id:557,index:42,name:'Wydin',x:3014,z:3204,reachable:true,optionsWithIndex:[{text:'Trade',opIndex:3}]},
   ],
  };
  const s:any={
   client:{ingame:true,ifType:()=>({colour:0xf80000})},
   tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
   bankObservation:()=>({generation,items:bankItems.map(i=>({id:i.id,count:i.count})),at:1}),
   direct:async(action:any)=>{
    directCalls.push(action);
    if(action.type==='bankDeposit'){
     const item=state.inventory.find((i:any)=>i.slot===action.slot);
     if(item){
      const removed=state.inventory.filter((i:any)=>i.id===item.id);
      const qty=removed.reduce((n:number,i:any)=>n+i.count,0);
      state.inventory=state.inventory.filter((i:any)=>i.id!==item.id);
      const existing=bankItems.find(b=>b.id===item.id);
      if(existing)existing.count+=qty;else bankItems.push({slot:bankItems.length,id:item.id,count:qty});
      generation++;
     }
    }else if(action.type==='bankWithdraw'){
     const row=bankItems.find(b=>b.slot===action.slot)!;
     row.count-=action.amount;
     const stackable=row.id===995;
     const held=stackable?state.inventory.find((i:any)=>i.id===row.id):undefined;
     if(held)held.count+=action.amount;else state.inventory.push({slot:state.inventory.length+10,id:row.id,count:action.amount});
     generation++;
    }
    return {success:true};
   },
   sdk:{
    getState:()=>state,
    getDialog:()=>({isOpen:false}),
    findNearbyLoc:(re:RegExp)=>re.test('Range')?{id:2728,x:2970,z:3209,name:'Range'}:null,
    sendCloseModal:async()=>{closeModals++;state.bank.isOpen=false;return {success:true};},
    sendCloseShop:async()=>{closeShops++;state.shop.isOpen=false;return {success:true};},
    sendInteractNpc:async(idx:number,op:number)=>{
     npcInteracts.push([idx,op]);
     state.shop.isOpen=true;
     state.shop.shopItems=idx===21?[{id:221,slot:0,count:10,buyPrice:3}]:[{id:2132,slot:0,count:10,buyPrice:1}];
     return {success:true};
    },
   },
   bot:{
    openBank:async()=>{state.bank.isOpen=true;generation++;return {success:true};},
    closeBank:async()=>{throw Error('non-blocking sendCloseModal expected');},
    openShop:async()=>{throw Error('direct sendInteractNpc expected for Betty and Wydin');},
    closeShop:async()=>{if(poor)return {success:true};throw Error('non-blocking sendCloseShop expected');},
    buyFromShop:async(shelf:any)=>{
     const price=shelf.id===221?5:shelf.buyPrice;
     if(state.inventory.find((i:any)=>i.id===995).count<price)return {success:false};
     state.inventory.push({slot:20+shelf.id,id:shelf.id,count:1});
     state.inventory.find((i:any)=>i.id===995).count-=price;
     return {success:true};
    },
    useItemOnLoc:async()=>{
     state.inventory=state.inventory.map((i:any)=>i.id===2132?{...i,id:2146}:i);
     return {success:true};
    },
   },
  };
  const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:10},coins:4,varps:{},items:[],worn:[],unlocks:[],questStages:{}} as any);
  const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
  const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls:any)=>{
   const to=ls[0].to;visited.push(`${to.x},${to.z}`);
   Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const path=spyOn(walking,'walkPath').mockImplementation(async(_w,pts:any)=>{
   const to=pts.at(-1);visited.push(`${to.x},${to.z}`);
   Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
  });
  try{
   if(poor){
    await expect(gatherQuestItems(s,'hetty',null,2000,{retainPackId:1265})).rejects.toThrow('missing 995:11');
    continue;
   }
   const res=await gatherQuestItems(s,'hetty',null,2000,{retainPackId:1265});
   expect(res.ok).toBe(true);
   const deposits=directCalls.filter(c=>c.type==='bankDeposit');
   const withdraws=directCalls.filter(c=>c.type==='bankWithdraw');
   // Single onion stays in pack (only 1351 deposited, 12 coins come as 10+1+1); 2 onions are normalized.
   expect(deposits).toHaveLength(onionCount===1?1:2);
   expect(withdraws.filter(w=>w.slot===0).map(w=>w.amount)).toEqual([10,1,1]);
   expect(withdraws).toHaveLength(onionCount===1?3:4);
   expect(res.purchases).toEqual([{id:221,coins:5},{id:2132,coins:1}]);
   expect(npcInteracts).toEqual([[21,3],[42,3]]);
   expect(closeModals).toBe(1);expect(closeShops).toBe(2);
   expect(visited).toEqual(['3092,3243','3013,3258','3015,3206','2969,3209']);
   expect(res.pack.map(i=>i.id).sort((a,b)=>a-b)).toEqual([221,995,1265,1957,2146]);
  }finally{for(const spy of [account,plan,route,walker,path])spy.mockRestore();}
 }
});

test('cookHettyMeat dispatches direct sendUseItemOnLoc and falls back to bot.useItemOnLoc on refusal',async()=>{
 for(const directOk of [true,false]){
  const state:any={inventory:[{id:2132,count:1,slot:4}]};
  const directCalls:number[][]=[],botCalls:number[]=[];
  const s:any={
   sdk:{
    getState:()=>state,
    findNearbyLoc:()=>({id:2728,x:2970,z:3209,name:'Range'}),
    sendUseItemOnLoc:async(slot:number,x:number,z:number,id:number)=>{
     directCalls.push([slot,x,z,id]);
     if(!directOk)return {success:false};
     state.inventory=[{id:state.inventory[0].id===2132?2142:2146,count:1,slot:4}];
     return {success:true};
    },
   },
   bot:{
    useItemOnLoc:async(item:any)=>{
     botCalls.push(item.id);
     state.inventory=[{id:item.id===2132?2142:2146,count:1,slot:4}];
     return {success:true};
    },
   },
  };
  const observe=async(pred:()=>boolean,label:string)=>{if(!pred())throw Error(label);};
  const transitions=await cookHettyMeat(s,observe);
  expect(transitions).toEqual([{from:2132,to:2142},{from:2142,to:2146}]);
  expect(directCalls).toEqual([[4,2970,3209,2728],[4,2970,3209,2728]]);
  expect(botCalls).toEqual(directOk?[]:[2132,2142]);
 }
});

test('Hetty from east of x=3150 banks at north booth 3092,3245, reuses a banked onion without pre-bank pickup, and picks Rimmington onion directly only when unstocked',async()=>{
 for(const mode of ['banked-onion','no-onion'] as const){
  let generation=1;
  const visited:string[]=[],locCalls:number[][]=[],useLocCalls:number[][]=[];
  const bankItems=mode==='banked-onion'
   ?[{slot:0,id:995,count:25},{slot:1,id:1957,count:1}]
   :[{slot:0,id:995,count:25}];
  const state:any={
   player:{level:0,worldX:3248,worldZ:3193,hp:10},
   inventory:[{slot:0,id:1265,count:1},{slot:1,id:1351,count:1}],
   bank:{isOpen:false,noteMode:false,items:bankItems},
   shop:{isOpen:false,shopItems:[]},
   nearbyNpcs:[
    {id:583,index:21,name:'Betty',x:3012,z:3259,reachable:true,optionsWithIndex:[{text:'Trade',opIndex:3}]},
    {id:557,index:42,name:'Wydin',x:3014,z:3204,reachable:true,optionsWithIndex:[{text:'Trade',opIndex:3}]},
   ],
  };
  const s:any={
   client:{ingame:true,ifType:()=>({colour:0xf80000})},
   tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
   bankObservation:()=>({generation,items:bankItems.map(i=>({id:i.id,count:i.count})),at:1}),
   direct:async(action:any)=>{
    if(action.type==='bankDeposit'){
     const item=state.inventory.find((i:any)=>i.slot===action.slot);
     if(item){
      const qty=state.inventory.filter((i:any)=>i.id===item.id).reduce((n:number,i:any)=>n+i.count,0);
      state.inventory=state.inventory.filter((i:any)=>i.id!==item.id);
      const existing=bankItems.find(b=>b.id===item.id);
      if(existing)existing.count+=qty;else bankItems.push({slot:bankItems.length,id:item.id,count:qty});
      generation++;
     }
    }else if(action.type==='bankWithdraw'){
     const row=bankItems.find(b=>b.slot===action.slot)!;
     row.count-=action.amount;
     const held=row.id===995?state.inventory.find((i:any)=>i.id===row.id):undefined;
     if(held)held.count+=action.amount;else state.inventory.push({slot:state.inventory.length+10,id:row.id,count:action.amount});
     generation++;
    }
    return {success:true};
   },
   sdk:{
    getState:()=>state,
    getDialog:()=>({isOpen:false}),
    findNearbyLoc:(re:RegExp)=>{
     if(re.test('Onion'))return {id:3366,x:2950,z:3255,name:'Onion'};
     if(re.test('Range'))return {id:2728,x:2970,z:3209,name:'Range'};
     return null;
    },
    sendInteractLoc:async(x:number,z:number,id:number,op:number)=>{
     locCalls.push([x,z,id,op]);
     if(id===3366)state.inventory.push({slot:29,id:1957,count:1});
     return {success:true};
    },
    sendUseItemOnLoc:async(slot:number,x:number,z:number,id:number)=>{
     useLocCalls.push([slot,x,z,id]);
     state.inventory=state.inventory.map((i:any)=>i.slot===slot?{...i,id:2146}:i);
     return {success:true};
    },
    sendCloseModal:async()=>{state.bank.isOpen=false;return {success:true};},
    sendCloseShop:async()=>{state.shop.isOpen=false;return {success:true};},
    sendInteractNpc:async(idx:number)=>{
     state.shop.isOpen=true;
     state.shop.shopItems=idx===21?[{id:221,slot:0,count:10,buyPrice:3}]:[{id:2132,slot:0,count:10,buyPrice:1}];
     return {success:true};
    },
   },
   bot:{
    openBank:async()=>{state.bank.isOpen=true;generation++;return {success:true};},
    closeBank:async()=>{throw Error('non-blocking sendCloseModal expected');},
    openShop:async()=>{throw Error('direct sendInteractNpc expected');},
    closeShop:async()=>{throw Error('non-blocking sendCloseShop expected');},
    interactLoc:async()=>{throw Error('direct sendInteractLoc expected for onion');},
    useItemOnLoc:async()=>{throw Error('direct sendUseItemOnLoc expected for range');},
    buyFromShop:async(shelf:any)=>{
     state.inventory.push({slot:20+shelf.id,id:shelf.id,count:1});
     state.inventory.find((i:any)=>i.id===995).count-=shelf.buyPrice;
     return {success:true};
    },
   },
  };
  const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:10},coins:4,varps:{},items:[],worn:[],unlocks:[],questStages:{}} as any);
  const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
  const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls:any)=>{
   const to=ls[0].to;visited.push(`${to.x},${to.z}`);
   Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const path=spyOn(walking,'walkPath').mockImplementation(async(_w,pts:any)=>{
   const to=pts.at(-1);visited.push(`${to.x},${to.z}`);
   Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
  });
  try{
   const res=await gatherQuestItems(s,'hetty',null,2000,{retainPackId:1265});
   expect(res.ok).toBe(true);
   expect(useLocCalls).toHaveLength(1);
   expect(useLocCalls[0]!.slice(1)).toEqual([2970,3209,2728]);
   if(mode==='banked-onion'){
    expect(visited).toEqual(['3092,3245','3013,3258','3015,3206','2969,3209']);
    expect(locCalls).toEqual([]);
    expect(bankItems.find(b=>b.id===1957)?.count).toBe(0);
    expect(res.pack.filter(i=>i.id===1957)).toHaveLength(1);
   }else{
    expect(visited).toEqual(['3092,3245','3013,3258','3015,3206','2950,3255','2969,3209']);
    expect(locCalls).toEqual([[2950,3255,3366,2]]);
   }
  }finally{for(const spy of [account,plan,route,walker,path])spy.mockRestore();}
 }
});

test('canGatherHettyFromPack enforces tool (worn or pack), onion, coins and free slot prerequisites',()=>{
 const basePack=[
  {id:1735,count:1},{id:1759,count:1},{id:1759,count:1},{id:1759,count:1},{id:1759,count:1},
  {id:995,count:60},{id:1438,count:1},{id:2309,count:1},{id:315,count:1},{id:1957,count:1},
 ];
 const wornPick=[{id:552,count:1},{id:1265,count:1}];
 expect(canGatherHettyFromPack(basePack,wornPick,1265)).toBe(true);
 // Pickaxe in pack instead of worn also qualifies.
 expect(canGatherHettyFromPack([...basePack,{id:1265,count:1}],[{id:552,count:1}],1265)).toBe(true);
 // Missing pickaxe falls back to bank.
 expect(canGatherHettyFromPack(basePack,[{id:552,count:1}],1265)).toBe(false);
 // Missing onion falls back to bank.
 expect(canGatherHettyFromPack(basePack.filter(i=>i.id!==1957),wornPick,1265)).toBe(false);
 // Fewer coins than the last eye on the shelf (11) and the beef (1) cost falls back to bank.
 expect(canGatherHettyFromPack(basePack.map(i=>i.id===995?{id:995,count:11}:i),wornPick,1265)).toBe(false);
 expect(canGatherHettyFromPack(basePack.map(i=>i.id===995?{id:995,count:12}:i),wornPick,1265)).toBe(true);
 // Fewer than 3 free slots when eye, meat and tail are needed falls back to bank.
 const full26=Array.from({length:24},()=>({id:1759,count:1})).concat([{id:1957,count:1},{id:995,count:12}]);
 expect(canGatherHettyFromPack(full26,wornPick,1265)).toBe(false);
 const full25=Array.from({length:23},()=>({id:1759,count:1})).concat([{id:1957,count:1},{id:995,count:12}]);
 expect(canGatherHettyFromPack(full25,wornPick,1265)).toBe(true);
 // Already holding eye + burnt meat needs only 0 gp and 1 free slot for the tail.
 const almostDone=Array.from({length:24},()=>({id:1759,count:1})).concat([{id:1957,count:1},{id:221,count:1},{id:2146,count:1}]);
 expect(canGatherHettyFromPack(almostDone,wornPick,1265)).toBe(true);
});

test('Hetty fromPack skips Draynor bank completely from coffin when prerequisites are held and falls back to bank if any is missing',async()=>{
 for(const mode of ['zero-bank','fallback-missing-onion'] as const){
  let generation=1,bankOpened=0,onBankCalls=0,closeModals=0;
  const visited:string[]=[],withdrawIds:number[]=[];
  const bankItems=[{slot:0,id:995,count:25},{slot:1,id:1957,count:1},{slot:2,id:1351,count:1}];
  const state:any={
   player:{level:0,worldX:3248,worldZ:3193,hp:10},
   inventory:[
    {slot:0,id:1735,count:1},{slot:1,id:1759,count:1},{slot:2,id:1759,count:1},{slot:3,id:1759,count:1},{slot:4,id:1759,count:1},
    {slot:5,id:995,count:60},{slot:6,id:1438,count:1},{slot:7,id:2309,count:1},{slot:8,id:315,count:1},
    ...(mode==='zero-bank'?[{slot:9,id:1957,count:1}]:[]),
   ],
   equipment:[{slot:2,id:552,count:1},{slot:3,id:1265,count:1}],
   bank:{isOpen:false,noteMode:false,items:bankItems},
   shop:{isOpen:false,shopItems:[]},
   nearbyNpcs:[
    {id:583,index:21,name:'Betty',x:3012,z:3259,reachable:true,optionsWithIndex:[{text:'Trade',opIndex:3}]},
    {id:557,index:42,name:'Wydin',x:3014,z:3204,reachable:true,optionsWithIndex:[{text:'Trade',opIndex:3}]},
   ],
  };
  const s:any={
   client:{ingame:true,ifType:()=>({colour:0xf80000})},
   tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),
   bankObservation:()=>({generation,items:bankItems.map(i=>({id:i.id,count:i.count})),at:1}),
   direct:async(action:any)=>{
    if(action.type==='bankDeposit'){
     const item=state.inventory.find((i:any)=>i.slot===action.slot);
     if(item){
      const qty=state.inventory.filter((i:any)=>i.id===item.id).reduce((n:number,i:any)=>n+i.count,0);
      state.inventory=state.inventory.filter((i:any)=>i.id!==item.id);
      const existing=bankItems.find(b=>b.id===item.id);
      if(existing)existing.count+=qty;else bankItems.push({slot:bankItems.length,id:item.id,count:qty});
      generation++;
     }
    }else if(action.type==='bankWithdraw'){
     const row=bankItems.find(b=>b.slot===action.slot)!;
     withdrawIds.push(row.id);
     row.count-=action.amount;
     const held=row.id===995?state.inventory.find((i:any)=>i.id===row.id):undefined;
     if(held)held.count+=action.amount;else state.inventory.push({slot:state.inventory.length+10,id:row.id,count:action.amount});
     generation++;
    }
    return {success:true};
   },
   sdk:{
    getState:()=>state,
    getDialog:()=>({isOpen:false}),
    findNearbyLoc:(re:RegExp)=>re.test('Range')?{id:2728,x:2970,z:3209,name:'Range'}:null,
    sendUseItemOnLoc:async(slot:number)=>{state.inventory=state.inventory.map((i:any)=>i.slot===slot?{...i,id:2146}:i);return {success:true};},
    sendCloseModal:async()=>{closeModals++;state.bank.isOpen=false;return {success:true};},
    sendCloseShop:async()=>{state.shop.isOpen=false;return {success:true};},
    sendInteractNpc:async(idx:number)=>{
     state.shop.isOpen=true;
     state.shop.shopItems=idx===21?[{id:221,slot:0,count:10,buyPrice:3}]:[{id:2132,slot:0,count:10,buyPrice:1}];
     return {success:true};
    },
   },
   bot:{
    openBank:async()=>{
     if(mode==='zero-bank')throw Error('zero-bank must not open Draynor bank');
     bankOpened++;state.bank.isOpen=true;generation++;return {success:true};
    },
    closeBank:async()=>{throw Error('non-blocking sendCloseModal expected');},
    openShop:async()=>{throw Error('direct sendInteractNpc expected');},
    closeShop:async()=>{throw Error('non-blocking sendCloseShop expected');},
    buyFromShop:async(shelf:any)=>{
     state.inventory.push({slot:20+shelf.id,id:shelf.id,count:1});
     state.inventory.find((i:any)=>i.id===995).count-=shelf.buyPrice;
     return {success:true};
    },
    useItemOnLoc:async()=>{throw Error('direct sendUseItemOnLoc expected');},
   },
  };
  const account=spyOn(sessionOwner,'accountOf').mockReturnValue({skills:{hitpoints:10},coins:60,varps:{},items:[],worn:[],unlocks:[],questStages:{}} as any);
  const plan=spyOn(routePlan,'planTripOffThread').mockImplementation(async(_from,to)=>({cost:1,legs:[{kind:'walk',to}]} as any));
  const route=spyOn(walking,'walkRoute').mockImplementation(async(_s,ls:any)=>{
   const to=ls[0].to;visited.push(`${to.x},${to.z}`);
   Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
  });
  const walker=spyOn(walking,'sessionWalker').mockResolvedValue({} as any);
  const path=spyOn(walking,'walkPath').mockImplementation(async(_w,pts:any)=>{
   const to=pts.at(-1);visited.push(`${to.x},${to.z}`);
   Object.assign(state.player,{worldX:to.x,worldZ:to.z});return {ok:true,ticks:1} as any;
  });
  try{
   const res=await gatherQuestItems(s,'hetty',null,2000,{fromPack:true,retainPackId:1265,onBank:()=>{onBankCalls++;}});
   expect(res.ok).toBe(true);
   if(mode==='zero-bank'){
    expect(bankOpened).toBe(0);
    expect(onBankCalls).toBe(0);
    expect(closeModals).toBe(0);
    expect(visited).toEqual(['3013,3258','3015,3206','2969,3209']);
    expect(res.fromPack).toBe(true);
    expect(res.pack.find(i=>i.id===995)?.count).toBe(56);
    expect(res.pack.find(i=>i.id===1438)?.count).toBe(1);
    expect(res.pack.filter(i=>i.id===1759)).toHaveLength(4);
    expect([1957,221,2146].every(id=>res.pack.some(i=>i.id===id))).toBe(true);
   }else{
    expect(bankOpened).toBe(1);
    expect(onBankCalls).toBe(1);
    expect(visited).toEqual(['3092,3245','3013,3258','3015,3206','2969,3209']);
    expect(withdrawIds).not.toContain(1265);
   }
  }finally{for(const spy of [account,plan,route,walker,path])spy.mockRestore();}
 }
});

