import{trioTinsayDoorExit,trioMonkeyApproach}from'./quest-tbwt-owned';
import {runNpcMagic,nativeNpcSpell} from '../../packages/workers/src/combat';
import {readFileSync} from 'node:fs';
import {describe,test,expect} from 'bun:test';
import { leaveJogreCave } from './jogre-cave';
import { cairnClimbState, onCairnIsle, tbwtBaitRoom, tbwtKeepsKnife, tbwtMeleeChoice, tbwtPutBowAway } from './quest-tbwt';

test('a shrimp in the last fishing slot can be dropped before gathering bait', () => {
    expect(tbwtBaitRoom(27, 1, 27)).toBe(true);
    expect(tbwtBaitRoom(27, 0, 27)).toBe(false);
    expect(tbwtBaitRoom(27, 0, 28)).toBe(true);
    expect(tbwtBaitRoom(28, 1, 28)).toBe(true);
    expect(tbwtBaitRoom(28, 0, 28)).toBe(false);
});

test('the knife that sliced the banana stays in a pack with room', () => {
    // Practice run 51796739570, seed 9: 23 items after the slice, 23 at most later.
    expect(tbwtKeepsKnife(23)).toBe(true);
    expect(tbwtKeepsKnife(25)).toBe(false);
});

test('the jogre cave climb needs the message and an observed surface position',async()=>{
 let at:any={worldX:2830,worldZ:9522,level:0},climbs=0;
 await leaveJogreCave({
  pos:()=>at,
  walk:async(_name,points)=>{expect(points).toEqual([{x:2831,z:9522,tol:0}]);at.worldX=2831;},
  opLoc:async(loc,op)=>{expect([loc.id,op]).toEqual([2585,1]);climbs++;return {success:true} as any;},
  converse:async(_choices,done)=>{expect(climbs).toBe(1);expect(done()).toBe(false);at=undefined;expect(done()).toBe(false);at={worldX:2823,worldZ:3120,level:0};return done();},
  step:async(_name,send,done)=>{await send();expect(done()).toBe(true);},
 });
});
import {trioPackEffect,trioAdmission,trioHuntReceipt,trioOwnedHandover,trioStopRequested,TRIO_ITEMS,TRIO_RECIPES,trioLogLoc,trioLogEffect,trioLogMessages,trioLogCrossing,trioLogHealth,trioHuntPoint} from './quest-tbwt-owned';
import {productionEffect} from '../../packages/workers/src/bank-artisan';
import {BotSDK} from '../../vendor/rs-sdk/sdk';
import {trioOwnedActions,trioMonkeySession,trioMonkeyContinuation,trioRenewMonkeyClaim,trioCompleteScreen,TRIO_TIMFRAKU_TERMINAL,TRIO_TAMAYU_AGILITY_TERMINAL,trioDialogReceipt,trioMonkeyBinding,trioMonkeyXpReceipt,trioOwnContext} from './quest-tbwt-owned';

describe('native Trio owned inputs and public receipts',()=>{
 test('actual SDK reconnect continuation cannot send on a replaced executor',async()=>{
  const sdk:any=new BotSDK({botUsername:'trio',actionTimeout:50}),client:any={executeBotAction:()=>{}},owner=client.executeBotAction;let wire=0;
  sdk.connectionState='reconnecting';sdk.ws={readyState:WebSocket.OPEN,send:()=>{wire++;}};sdk.waitForConnection=async()=>{await Promise.resolve();client.executeBotAction=()=>{};sdk.connectionState='connected';};
  const view=trioOwnedActions({sdk,client,direct:async()=>{wire++;}}as any,()=>{if(client.executeBotAction!==owner)throw Error('Trio owner replaced');});
  const r=await view.sdk.sendUseItem(0);expect(r.success).toBe(false);expect(r.message).toContain('owner replaced');expect(wire).toBe(0);expect(()=>view.direct({}as any)).toThrow('owner replaced');
 });
 test('fresh NPC dialog-only page qualifies; cached old page and old history never do',()=>{
  let state:any={recentDialogs:[{tick:1,observationId:1,text:['What a foolish question! Now leave!']}],dialog:{isOpen:true,pageId:'old',text:'What a foolish question! Now leave!'},gameMessages:[]};
  const seen=trioDialogReceipt(()=>state,()=>2);expect(seen(/foolish question/i)).toBe(false);state={...state,recentDialogs:[...state.recentDialogs,{tick:3,observationId:2,text:['What a foolish question! Now leave!']}],dialog:{isOpen:true,pageId:'fresh',text:'What a foolish question! Now leave!'}};expect(seen(/foolish question/i)).toBe(true);expect(state.gameMessages).toEqual([]);
 });
 test('Trio nonretaliating Monkey face NONE retains original binding through real corpse',()=>{
  const native={};expect(trioMonkeyBinding({id:132,index:7,targetIndex:-1},native,native,7,32769,false)).toBe(true);expect(trioMonkeyBinding(undefined,undefined,native,7,32769,true)).toBe(true);expect(trioMonkeyBinding({id:132,index:7,targetIndex:32770},native,native,7,32769,false)).toBe(false);expect(trioMonkeyBinding({id:132,index:7,targetIndex:-1},{},native,7,32769,false)).toBe(false);
  expect(trioMonkeyXpReceipt(3,712,195,25)).toBe(6);expect(trioMonkeyXpReceipt(3,713,195,25)).toBe(6);expect(trioMonkeyXpReceipt(3,662,162,25)).toBe(false);expect(trioMonkeyXpReceipt(3,762,227,25,70)).toBe(7);expect(trioMonkeyXpReceipt(3,812,260,25,70)).toBe(false);
 });
 test('caller-selected STOP_FILE and each ordinary stop path halt without touching shared files',()=>{
  const old=process.env.STOP_FILE;try{process.env.STOP_FILE='.practice/local-trio-stop';for(const path of ['.practice/local-trio-stop','.practice/stop-all','.practice/stop-trio','.practice/stop-quest-tbwt'])expect(trioStopRequested('trio',false,p=>p===path)).toBe(true);}finally{if(old===undefined)delete process.env.STOP_FILE;else process.env.STOP_FILE=old;}
 });
 test('CLI settlement context refuses a replacement client, executor or life',()=>{
  const client={executeBotAction:()=>{},selfSlot:1},s:any={client,sdk:{getState:()=>({player:{isDead:false,lifeId:1,respawnCount:0}})}};const own=trioOwnContext(s);expect(own()).toBe(true);client.executeBotAction=()=>{};expect(own()).toBe(false);
 });
 test('ordinary prequest kit fits 28 slots; no progress items substitute for actual hunts',()=>{
  expect(TRIO_ITEMS.bait).toBe(3150);expect(TRIO_ITEMS.runeKp).toBe(3175);
  const s:any={client:{membersAccount:1,var:{320:0,321:0,108:0},ingame:true,ifType:()=>({colour:0x00f800})},sdk:{getState:()=>({player:{worldX:2781,worldZ:3086,level:0,isDead:false},autoRetaliateEnabled:false}),getSkill:(n:string)=>({level:n==='Hitpoints'?99:40}),getInventory:()=>[{id:3150,count:21},...[3032,3171,3128,3164,401,379].map(id=>({id,count:1})),{id:558,count:40}],getEquipment:()=>[{id:1381,count:1,slot:3}]}};
  expect(()=>trioAdmission(s,()=>[{name:'Jungle Potion',state:'complete'},{name:'Tai Bwo Wannai Trio',state:'not started'}] as any)).not.toThrow();
  s.sdk.getInventory=()=>[{id:3166,count:1}];expect(()=>trioAdmission(s,()=>[])).toThrow();
 });
 test('exact handover rejects mixed unexplained changes and incomplete payment',()=>{
  expect(trioPackEffect({3150:21,379:1},{3150:1,379:1},{3150:-20})).toBe(true);
  expect(trioPackEffect({3150:21,379:1},{3150:1,379:0},{3150:-20})).toBe(false);
  expect(trioPackEffect({3150:21},{3150:2},{3150:-20})).toBe(false);
 });
 test('existing production equation proves bait and sandwich recipes without a second production loop',()=>{
  for(const r of TRIO_RECIPES){const items=Object.fromEntries(r.inputs.map(i=>[i.id,i.units]));expect(productionEffect(r,{items,xp:0},{items:{[r.product]:1},xp:0})).toBe('made');expect(productionEffect(r,{items,xp:0},{items:{[r.product]:1,995:1},xp:0})).toBe('invalid');}
 });
 test('first actual hunt returns around the live Tamayu; only the supplied hunt has a fixed return',()=>{
  const context={index:2008,life:1,respawns:0},p=(x:number,z:number,tick:number,tamayu?:{id:number;index:number;x:number;z:number})=>({x,z,tick,level:0,life:1,respawns:0,fresh:true,tamayu});
  const away=p(2520,4568,1),returned=p(2842,3043,2,{id:1167,index:2008,x:2839,z:3043});
  expect(trioHuntReceipt([away,returned],false,context)).toBe(true);
  expect(trioHuntReceipt([returned],false,context)).toBe(false);
  expect(trioHuntReceipt([away,{...returned,tamayu:{...returned.tamayu!,index:2009}}],false,context)).toBe(false);
  expect(trioHuntReceipt([away,{...returned,life:2}],false,context)).toBe(false);
  expect(trioHuntReceipt([away,{...returned,tamayu:undefined}],false,context)).toBe(false);
  expect(trioHuntReceipt([away,p(2842,3043,2,{id:1167,index:2008,x:2850,z:3042})],false,context)).toBe(true);
  expect(trioHuntReceipt([p(2537,4568,1),p(2848,3039,2)],true,context)).toBe(true);
  expect(trioHuntReceipt([away,p(2848,3039,2)],true,context)).toBe(false);
  expect(trioHuntReceipt([p(2537,4568,1),returned],true,context)).toBe(false);
 });
 test('actual handover caller waits through pre-debit dialogue and lost reply exactly once',async()=>{
  let items:Record<number,number>={3166:1,379:1},sends=0,polls=0,ready=false;
  const r=await trioOwnedHandover({read:()=>items,guard:()=>{},send:async()=>{sends++;throw Error('lost transport reply');},settle:async done=>{expect(done()).toBe(false);polls++;items={3167:1,3183:1,379:1};expect(done()).toBe(false);ready=true;return done();}},{3166:-1,3167:1,3183:1},()=>ready);
  expect(sends).toBe(1);expect(polls).toBe(1);expect(r.replyUnknown).toBe(true);
 });
 test('unknown payment never redispatches and unrelated item loss never qualifies',async()=>{
  for(const items of [{3166:1,379:1},{3167:1,3183:1}] as Record<number,number>[]){let state:Record<number,number>={3166:1,379:1},sends=0;
   await expect(trioOwnedHandover({read:()=>state,guard:()=>{},send:async()=>{sends++;throw Error('unknown');},settle:async done=>{state=items;return done();}},{3166:-1,3167:1,3183:1})).rejects.toThrow('no retry');expect(sends).toBe(1);
  }
 });
 test('stop or foreign life during dialogue blocks continuation even after exact item publication',async()=>{
  let changed=false,sends=0;await expect(trioOwnedHandover({read:():Record<number,number>=>changed?{}:{3164:1},guard:()=>{if(changed)throw Error('new life');},send:async()=>{sends++;},settle:async done=>{changed=true;return done();}},{3164:-1})).rejects.toThrow('new life');expect(sends).toBe(1);
  let path='';expect(trioStopRequested('trio',false,p=>{path=p;return p==='.practice/stop-quest-tbwt';})).toBe(true);expect(path).toBe('.practice/stop-quest-tbwt');
 });
});

describe('finite native river log component crossings',()=>{
 const before=(east=true)=>({x:east?2906:2910,z:3049,level:0,hp:99,stock:{379:1,558:20},xp:{Agility:100,Magic:0}});
 test('source binds both linked ground decorations and finite success/failure XP/damage',async()=>{
  const {readFileSync}=await import('node:fs'),source=readFileSync('vendor/rs-sdk/server/content/scripts/skill_agility/scripts/shortcuts.rs2','utf8').split('[oploc1,zq_logbalance]')[1]!.split('[proc,get_island_rope_var]')[0]!;
  for(const text of['stat_advance(agility, 20)','stat_advance(agility, 40)','~damage_self(calc(((stat(hitpoints) * 6) / 100) + 1))','0_45_47_29_51','0_45_47_23_49'])expect(source).toContain(text);
  const map=readFileSync('vendor/rs-sdk/server/content/maps/m45_47.jm2','utf8');for(const x of[27,29]){expect(map).toContain(`1 ${x} 41: 2332 22 1`);expect(map).toContain(`1 ${x} 41: h6 o42 f2`);}
 });
 test('both directions accept exact success or bounded washed arrival on desired bank',()=>{for(const east of[true,false]){const b=before(east),success={...b,x:b.x+(east?4:-4),xp:{...b.xp,Agility:200}},washed={...b,x:east?2909:2903,z:east?3059:3057,hp:93,xp:{...b.xp,Agility:150}};expect(trioLogEffect(b,success,east,25,true,false)?.kind).toBe('success');expect(trioLogEffect(b,washed,east,25,false,true)).toEqual({kind:'washed',hpLoss:6,agilityXP:50});for(const bad of[{...washed,hp:92},{...washed,stock:{379:0,558:20}},{...washed,xp:{...washed.xp,Magic:1}},{...washed,level:1}])expect(trioLogEffect(b,bad,east,25,false,true)).toBeUndefined();}});
 test('fresh system outcomes only; stale/player chat do not credit a crossing',()=>{const m={type:0,sender:'',fromSelf:false,observationId:5,text:'You make it across the log without any problems.'};expect(trioLogMessages([m],4).success).toBe(true);expect(trioLogMessages([m],5).success).toBe(false);expect(trioLogMessages([{...m,sender:'other',type:2}],4).success).toBe(false);expect(trioLogMessages([{...m,fromSelf:true}],4).success).toBe(false);});
 test('actual packed upper-scene log witness rejects stale/wrong identity and unknown presence before any input',()=>{for(const east of[true,false]){const p={worldX:east?2906:2910,worldZ:3049,level:0},x=(east?2907:2909)-2880,z=3049-3000;let tag=(0x40000000+(2332<<14)+(z<<7)+x),age=0,own=true;const s:any={client:{mapBuildBaseX:2880,mapBuildBaseZ:3000,minusedlevel:0,world:{gdType:(l:number)=>l===1?tag:0}},sdk:{getState:()=>({player:p}),getStateAge:()=>age}},type={name:'A wooden log',op:['Cross']};expect(trioLogLoc(s,east,()=>own,type)?.id).toBe(2332);tag^=1;expect(trioLogLoc(s,east,()=>own,type)).toBeUndefined();tag^=1;age=5001;expect(trioLogLoc(s,east,()=>own,type)).toBeUndefined();age=0;own=false;expect(trioLogLoc(s,east,()=>own,type)).toBeUndefined();}});
 test('one dispatched attempt can reconcile lost acknowledgement; unknown never repeats',async()=>{for(const known of[true,false]){let tick=0,sends=0,state=before();const result=trioLogCrossing({baseHP:()=>99,rapidHealOff:()=>true,tick:()=>tick,read:()=>state,guard:()=>{},send:async()=>{sends++;throw Error('lost reply');},messages:()=>({success:known&&tick>=2,failure:false}),step:async()=>{tick++;if(known&&tick===2)state={...state,x:2910,xp:{...state.xp,Agility:200}};}},true,25);if(known)expect((await result).replyUnknown).toBe(true);else await expect(result).rejects.toThrow('no repeat');expect(sends).toBe(1);}});
 test('unfunded HP and ownership loss cannot dispatch or continue into another input',async()=>{let sends=0;await expect(trioLogCrossing({baseHP:()=>99,rapidHealOff:()=>true,tick:()=>0,read:()=>({...before(),hp:35}),guard:()=>{},send:async()=>{sends++;},step:async()=>{},messages:()=>({success:false,failure:false})},true,25)).rejects.toThrow('funded');expect(sends).toBe(0);let changed=false;await expect(trioLogCrossing({baseHP:()=>99,rapidHealOff:()=>true,tick:()=>0,read:()=>before(),guard:()=>{if(changed)throw Error('new life');},send:async()=>{sends++;changed=true;},step:async()=>{},messages:()=>({success:false,failure:false})},true,25)).rejects.toThrow('new life');expect(sends).toBe(1);});
});

test('log HP trajectory admits only one current-HP fall and source100-tick capped regeneration',()=>{
 const h=trioLogHealth(99,99,0);expect(h(99,0,false)[0]!.falls).toBe(0);expect(h(93,1,true)[0]!.damage).toBe(6);expect(h(94,2,true)[0]).toMatchObject({hp:94,falls:1,regens:1,damage:6});expect(()=>h(95,3,true)).toThrow('unexplained');
 const before=trioLogHealth(93,99,0);expect(before(94,1,false)[0]!.regens).toBe(1);expect(before(88,2,true)[0]).toMatchObject({hp:88,falls:1,regens:1,damage:6});expect(()=>before(87,3,true)).toThrow('unexplained');
 const noFall=trioLogHealth(99,99,0);expect(()=>noFall(93,1,false)).toThrow('unexplained');expect(()=>trioLogHealth(100,99,0)).toThrow('base HP');
});
test('actual crossing caller survives post-fall and pre-fall regen through three quiet samples',async()=>{
 for(const pre of[false,true]){let tick=0,sends=0,state={x:2906,z:3049,level:0,hp:pre?93:99,stock:{379:1},xp:{Agility:100,Magic:0}};
 const r=await trioLogCrossing({baseHP:()=>99,rapidHealOff:()=>true,tick:()=>tick,read:()=>state,guard:()=>{},send:async()=>{sends++;},messages:()=>({success:false,failure:tick>=(pre?2:1)}),step:async()=>{tick++;if(tick===1)state=pre?{...state,hp:94}:{...state,x:2909,z:3059,hp:93,xp:{...state.xp,Agility:150}};if(tick===2)state=pre?{...state,x:2909,z:3059,hp:88,xp:{...state.xp,Agility:150}}:{...state,hp:94};}},true,25);
 expect(r.kind).toBe('washed');expect(r.after.hp).toBe(pre?88:94);expect(r.healthTrajectories).toContainEqual({hp:pre?88:94,falls:1,regens:1,damage:6});expect(sends).toBe(1);expect(r.end).toBe(4);
 }
});
test('actual log caller refuses Rapid Heal and extra damage without another input',async()=>{
 for(const rapid of[false,true]){let tick=0,sends=0,state={x:2906,z:3049,level:0,hp:99,stock:{379:1},xp:{Agility:100,Magic:0}};await expect(trioLogCrossing({baseHP:()=>99,rapidHealOff:()=>!rapid,tick:()=>tick,read:()=>state,guard:()=>{},send:async()=>{sends++;},messages:()=>({success:false,failure:true}),step:async()=>{tick++;state={...state,hp:tick===1?93:92};}},true,25)).rejects.toThrow();expect(sends).toBe(rapid?0:1);}
});

test('hunt sampling uses same-index received NPC head rather than rendered interpolation',()=>{
 const state:any={player:{worldX:2842,worldZ:3043,level:0,lifeId:1,respawnCount:0},nearbyNpcs:[{id:1167,index:2008,x:2837,z:3043}]};const client:any={mapBuildBaseX:2800,mapBuildBaseZ:3000,minusedlevel:0,localPlayer:{routeX:[42],routeZ:[43]},npc:{2008:{type:{id:1167},routeX:[39],routeZ:[43]}}},s:any={client,tick:()=>2,sdk:{getState:()=>state,getStateAge:()=>0}};
 expect(trioHuntPoint(s,2008)?.tamayu).toEqual({id:1167,index:2008,x:2839,z:3043});client.npc[2008].type.id=1168;expect(trioHuntPoint(s,2008)?.tamayu).toBeUndefined();
});

test('Tamayu agility handover waits for fresh post-delay terminal page before the next spear input',async()=>{let tick=620,items:Record<number,number>={3032:1,3171:1},sends=0;let state:any={recentDialogs:[{tick:1,observationId:1,text:['I feel agile enough to finally match the Shaikahan!']}],dialog:{isOpen:false,pageId:'old'}};const seen=trioDialogReceipt(()=>state,()=>tick);await trioOwnedHandover({read:()=>items,guard:()=>{},send:async()=>{sends++;items={3171:1};},settle:async done=>{expect(done()).toBe(false);for(tick=621;tick<=623;tick++)expect(done()).toBe(false);state={...state,recentDialogs:[...state.recentDialogs,{tick:624,observationId:2,text:['Thank you Bwana. Now I must prepare for my next hunt.']}]};tick=624;expect(done()).toBe(false);state={...state,recentDialogs:[...state.recentDialogs,{tick:625,observationId:3,text:['I feel agile enough to finally match the Shaikahan!']}]};tick=625;return done();}},{3032:-1},()=>seen(TRIO_TAMAYU_AGILITY_TERMINAL));expect(sends).toBe(1);expect(items).toEqual({3171:1});const native=readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_tbwt/scripts/tbwt_tamayu.rs2','utf8');expect(native.indexOf('p_delay(3);')).toBeLessThan(native.indexOf('I feel agile enough to finally match the Shaikahan!'));});

test('Monkey actual scoped session shadows frozen owned SDK descriptor without bypassing reconnect guard',async()=>{const sdk:any=new BotSDK({botUsername:'trio',actionTimeout:50});sdk.getState=()=>({nearbyNpcs:[{index:1},{index:2}]});const client:any={executeBotAction:()=>{}};const original=client.executeBotAction;let wire=0;sdk.connectionState='reconnecting';sdk.ws={readyState:WebSocket.OPEN,send:()=>{wire++;}};sdk.waitForConnection=async()=>{await Promise.resolve();client.executeBotAction=()=>{};sdk.connectionState='connected';};const owned=trioOwnedActions({sdk,client,direct:async()=>{wire++;}}as any,()=>{if(client.executeBotAction!==original)throw Error('owner replaced');});expect(Object.getOwnPropertyDescriptor(owned,'sdk')).toMatchObject({writable:false,configurable:false});const scoped=trioMonkeySession(owned,2);expect(scoped.sdk.getState()?.nearbyNpcs).toEqual([{index:2}]as any);const r=await scoped.sdk.sendUseItem(0);expect(r.success).toBe(false);expect(r.message).toContain('owner replaced');expect(wire).toBe(0);expect(()=>scoped.direct({}as any)).toThrow('owner replaced');});

test('actual Monkey magic consumer retains false blank failure when stop follows one paid cast',async()=>{let tick=0,magic=0,inputs=0,stopped=false,finished=false;const listeners=new Set<()=>void>(),inventory=[{id:558,count:2}],player={lifeId:1,respawnCount:0,isDead:false,level:0,worldX:2836,worldZ:3030};const s:any={client:{selfSlot:1,var:Array(109).fill(0)},ended:new Promise(()=>{}),tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},bot:{dismissBlockingUI:async()=>{}},sdk:{getState:()=>({player,nearbyNpcs:[{id:132,index:1999,hp:6,reachable:true,inCombat:false,distance:1,targetIndex:-1,optionsWithIndex:[{text:'Attack'}]}]}),getInventory:()=>inventory,getEquipment:()=>[{id:1381,slot:3}],getSkill:()=>({level:99}),getSkillXp:(name:string)=>name==='Magic'?magic:0},direct:async()=>{inputs++;inventory[0]!.count--;magic=137.5;return{success:true};}};const pending=runNpcMagic(s,nativeNpcSpell('wind_strike'),{npc:132,casts:1,cap:45,members:true,hpFloor:35,stop:()=>stopped}).then(r=>{finished=true;return r;});for(let n=0;n<50&&!finished;n++){tick++;if(tick===4)stopped=true;for(const cb of [...listeners])cb();for(let i=0;i<12;i++)await Promise.resolve();}const r=await pending;expect(r).toMatchObject({ok:false,casts:1,failure:''});expect(inputs).toBe(1);expect(inventory[0]!.count).toBe(1);});

test('Monkey passive continuation requires an accepted child window and exact continuous combat witness',()=>{const n={id:132,index:2003,targetIndex:-1,lastCombatTick:675},claim={start:671,end:681,combat:675};expect(trioMonkeyContinuation(n,2003,claim,682,true)).toBe(true);for(const bad of[{...n,index:2004},{...n,id:128},{...n,targetIndex:32770},{...n,lastCombatTick:676}])expect(trioMonkeyContinuation(bad,2003,claim,682,true)).toBe(false);expect(trioMonkeyContinuation(n,2003,undefined,682,true)).toBe(false);expect(trioMonkeyContinuation(n,2003,{...claim,start:676},682,true)).toBe(false);expect(trioMonkeyContinuation(n,2003,claim,727,true)).toBe(false);expect(trioMonkeyContinuation(n,2003,claim,682,false)).toBe(false);});
test('actual four-child Monkey magic continues only its paid nonretaliating original target',async()=>{let tick=0,magic=0,inputs=0,claim:{start:number;end:number;combat:number}|undefined;const listeners=new Set<()=>void>(),inventory=[{id:558,count:6}],player={lifeId:1,respawnCount:0,isDead:false,level:0,worldX:2836,worldZ:3030},n={id:132,index:2003,hp:6,reachable:true,inCombat:false,distance:1,targetIndex:-1,lastCombatTick:null as number|null,optionsWithIndex:[{text:'Attack'}]};const sdk:any={getState:()=>({player,nearbyNpcs:[n]}),getInventory:()=>inventory,getEquipment:()=>[{id:1381,slot:3}],getSkill:()=>({level:99}),getSkillXp:(name:string)=>name==='Magic'?magic:0};const raw:any={client:{selfSlot:1,var:Array(109).fill(0)},ended:new Promise(()=>{}),tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},sdk,direct:async()=>{inputs++;inventory[0]!.count--;magic+=137.5;n.inCombat=true;if(inputs<=2)n.lastCombatTick=tick;return{success:true};}};const owned=trioOwnedActions(raw,()=>{}),scoped=trioMonkeySession(owned,2003);scoped.bot.dismissBlockingUI=async()=>{};const drive=async(p:ReturnType<typeof runNpcMagic>)=>{let done=false;void p.then(()=>done=true);for(let k=0;k<50&&!done;k++){for(let m=0;m<12;m++)await Promise.resolve();tick++;for(const cb of [...listeners])cb();}return p;};const start=tick,first=await drive(runNpcMagic(scoped,nativeNpcSpell('wind_strike'),{npc:132,casts:1,cap:45,members:true,hpFloor:35}));expect(first.ok).toBe(true);claim={start,end:tick,combat:n.lastCombatTick!};const strict=await runNpcMagic(scoped,nativeNpcSpell('wind_strike'),{npc:132,casts:1,cap:45,members:true,hpFloor:35});expect(strict.stop).toBe('no eligible target');expect(strict.casts).toBe(0);const secondStart=tick,second=await drive(runNpcMagic(scoped,nativeNpcSpell('wind_strike'),{npc:132,casts:1,cap:45,members:true,hpFloor:35,ownedPassiveTarget:t=>trioMonkeyContinuation(t,2003,claim,tick,true)}));expect(second.ok).toBe(true);expect(inputs).toBe(2);claim=trioRenewMonkeyClaim(claim,{...second,start:secondStart,end:tick},n.lastCombatTick);for(let splash=0;splash<2;splash++){const began=tick,r=await drive(runNpcMagic(scoped,nativeNpcSpell('wind_strike'),{npc:132,casts:1,cap:45,members:true,hpFloor:35,ownedPassiveTarget:t=>trioMonkeyContinuation(t,2003,claim,tick,true)}));expect(r.ok).toBe(true);claim=trioRenewMonkeyClaim(claim,{...r,start:began,end:tick},n.lastCombatTick);}expect(inputs).toBe(4);expect(inventory[0]!.count).toBe(2);const refused=await runNpcMagic(scoped,nativeNpcSpell('wind_strike'),{npc:132,casts:1,cap:45,members:true,hpFloor:35,ownedPassiveTarget:()=>{throw Error('original owner changed');}});expect(refused.failure).toContain('original owner changed');expect(inputs).toBe(4);});

test('four accepted Monkey casts retain the same hit witness through two consecutive paid splashes',()=>{let claim=trioRenewMonkeyClaim(undefined,{ok:true,casts:1,attempts:1,start:671,end:681},675);expect(claim).toEqual({start:671,end:681,combat:675});claim=trioRenewMonkeyClaim(claim,{ok:true,casts:1,attempts:1,start:682,end:692},686);expect(claim).toEqual({start:682,end:692,combat:686});claim=trioRenewMonkeyClaim(claim,{ok:true,casts:1,attempts:1,start:693,end:703},686);expect(claim).toEqual({start:682,end:703,combat:686});claim=trioRenewMonkeyClaim(claim,{ok:true,casts:1,attempts:1,start:704,end:714},686);expect(trioMonkeyContinuation({id:132,index:1996,targetIndex:-1,lastCombatTick:686},1996,claim,715,true)).toBe(true);expect(claim).toEqual({start:682,end:714,combat:686});for(const child of[{ok:false,casts:1,attempts:1,start:715,end:725},{ok:true,casts:0,attempts:0,start:715,end:715},{ok:true,casts:1,attempts:2,start:715,end:725},{ok:true,casts:1,attempts:1,start:760,end:770}])expect(trioRenewMonkeyClaim(claim,child,686)).toBeUndefined();expect(trioRenewMonkeyClaim(claim,{ok:true,casts:1,attempts:1,start:715,end:725},700)).toBeUndefined();expect(trioRenewMonkeyClaim(undefined,{ok:true,casts:1,attempts:1,start:715,end:725},686)).toBeUndefined();});

test('Timfraku final reward waits for fresh separately queued sons page after early quest completion',()=>{let tick=1240;const terminal='You should go and see my sons in the village. I think they have something for you.';let state:any={recentDialogs:[{tick:1,observationId:1,text:[terminal]}],dialog:{isOpen:false,pageId:'old'}};const seen=trioDialogReceipt(()=>state,()=>tick),before={379:1},after={379:1,995:2000},reward=()=>trioPackEffect(before,after,{995:2000})&&seen(TRIO_TIMFRAKU_TERMINAL);expect(reward()).toBe(false);for(tick=1241;tick<=1243;tick++)expect(reward()).toBe(false);state={...state,recentDialogs:[...state.recentDialogs,{tick:1244,observationId:2,text:[terminal]}],dialog:{isOpen:true,pageId:'queued',text:terminal}};tick=1244;expect(reward()).toBe(true);expect(state.dialog.isOpen).toBe(true);const native=readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_tbwt/scripts/quest_tbwt.rs2','utf8');expect(native.indexOf('send_quest_complete')).toBeLessThan(native.indexOf('queue(tbwt_timfraku_talk_to_sons'));const worker=readFileSync('scripts/generated/quest-tbwt-owned.ts','utf8');expect(worker).toContain("q.name==='Tai Bwo Wannai Trio'&&q.state==='complete')===true,TRIO_TIMFRAKU_TERMINAL)");expect(worker).toContain('guard();await quiet();mark(label);');});

test('actual completed Trio screen acknowledgement releases separately queued terminal without a world input',async()=>{let ui={isOpen:true,interfaceId:1741},reward=true,sends=0;const inventory=[{id:995,count:2000}],s:any={sdk:{getState:()=>({interface:ui,inventory,skills:[]}),getInventory:()=>inventory,sendClickComponent:async()=>{throw Error("Native reward button has no handler");},sendCloseModal:async()=>{sends++;ui={isOpen:false,interfaceId:-1};return{success:true};}}};await trioCompleteScreen(s,()=>reward,()=>{},20);expect(sends).toBe(1);for(const mode of['reward','interface','stop']){ui={isOpen:true,interfaceId:mode==='interface'?123:1741};reward=mode!=='reward';await expect(trioCompleteScreen(s,()=>reward,()=>{if(mode==='stop')throw Error('stopped');},20)).rejects.toThrow();}expect(sends).toBe(1);});

test('quest completion UI close followed by fresh queued terminal and Continue is required before ladder admission',async()=>{let tick=1218,closed=false,continued=false;const terminal='You should go and see my sons in the village. I think they have something for you.';let state:any={interface:{isOpen:true,interfaceId:1741},inventory:[{id:995,count:2000}],skills:[],recentDialogs:[],dialog:{isOpen:false}};const seen=trioDialogReceipt(()=>state,()=>tick),s:any={sdk:{getState:()=>state,getInventory:()=>state.inventory,sendClickComponent:async()=>{throw Error("Native reward button has no handler");},sendCloseModal:async()=>{closed=true;state.interface={isOpen:false,interfaceId:-1};return{success:true};}}};expect(seen(TRIO_TIMFRAKU_TERMINAL)).toBe(false);await trioCompleteScreen(s,()=>true,()=>{},30);expect(closed).toBe(true);expect(seen(TRIO_TIMFRAKU_TERMINAL)).toBe(false);tick=1219;state.recentDialogs=[{tick,observationId:1,text:[terminal]}];state.dialog={isOpen:true,pageId:'sons',text:terminal};expect(seen(TRIO_TIMFRAKU_TERMINAL)).toBe(true);const ready=()=>seen(TRIO_TIMFRAKU_TERMINAL)&&!state.dialog.isOpen;expect(ready()).toBe(false);state.dialog.isOpen=false;continued=true;expect(continued&&ready()).toBe(true);const src=readFileSync('scripts/generated/quest-tbwt-owned.ts','utf8');expect(src).toContain("await trioCompleteScreen(s,done,original,deadline-s.tick())");expect(src).toContain('client.var[101]-questPoints0===2');});
test('Trio modal closure reconciles lost ACK but never repeats a failed or asset-changing close',async()=>{for(const mode of ['lost','ineffective','debit']){let tick=0,sends=0;const ui={isOpen:true,interfaceId:1741},inventory=[{id:995,count:2000}],s:any={tick:()=>tick,onTick:(f:any)=>{const h=setInterval(()=>{tick++;f();},1);return()=>clearInterval(h);},sdk:{getState:()=>({interface:ui,skills:[]}),getInventory:()=>inventory,sendClickComponent:async()=>{throw Error('missing Native button');},sendCloseModal:async()=>{sends++;if(mode!=='ineffective')ui.isOpen=false;if(mode==='debit')inventory[0]!.count--;throw Error('lost acknowledgement');}}};if(mode==='lost')await trioCompleteScreen(s,()=>true,()=>{},12);else await expect(trioCompleteScreen(s,()=>true,()=>{},12)).rejects.toThrow('close unknown');expect(sends).toBe(1);}});

test('fleeing original Monkey is approached before a new child anchors its ten-tile leash',async()=>{for(const mode of ['far','near','moved','replaced','stopped']){const p:any={worldX:mode==='near'?2824:2835,worldZ:3030,level:0},n:any={index:1996,id:132,x:2821,z:3036},native:any={type:{id:132}},client:any={npc:{1996:native}},s:any={client,sdk:{getState:()=>({player:p,nearbyNpcs:[n]})}};let walks=0;const q:any={walk:async(_:any,[to]:any)=>{walks++;expect(to).toEqual({x:2821,z:3036,tol:3});p.worldX=2824;p.worldZ=3036;if(mode==='moved')n.x=2800;if(mode==='replaced')client.npc[1996]={type:{id:132}};}};const run=trioMonkeyApproach(s,q,1996,()=>{if(mode==='stopped')throw Error('stopped');});if(['moved','replaced','stopped'].includes(mode))await expect(run).rejects.toThrow();else await run;expect(walks).toBe(mode==='near'||mode==='stopped'?0:1);}});

test('Tinsay closed doorway exits once and waits out Native inviswall before the next reward',async()=>{
 for(const mode of ['closed','away','missing','debit','stopped']){let tick=0,inputs=0;const player={level:0,worldX:mode==='away'?2793:2792,worldZ:3054},inventory=[{id:995,count:2000}],door={id:779,x:2792,z:3054,optionsWithIndex:[{opIndex:1,text:'Open'}]};const s:any={tick:()=>tick,onTick:(f:any)=>{const h=setInterval(()=>{tick++;f();},1);return()=>clearInterval(h);},sdk:{getState:()=>({player,nearbyLocs:mode==='missing'?[]:[door]}),getInventory:()=>inventory}},q:any={opLoc:async()=>{inputs++;player.worldZ++;if(mode==='debit')inventory[0]!.count--;},step:async(_label:any,send:any,ok:any,_cap:any,tries:any)=>{expect(tries).toBe(1);await send();expect(ok()).toBe(true);}},guard=()=>{if(mode==='stopped')throw Error('stop');};
 if(['missing','debit','stopped'].includes(mode))await expect(trioTinsayDoorExit(s,q,guard)).rejects.toThrow();else await trioTinsayDoorExit(s,q,guard);
 expect(inputs).toBe(mode==='closed'||mode==='debit'?1:0);if(inputs)expect(tick).toBeGreaterThanOrEqual(4);
 }
});

test('selectUncontestedTbwtNpc skips contested, unreachable, and backed-off targets while quest-tbwt filters combat loot', async () => {
    const { selectUncontestedTbwtNpc } = await import('./quest-tbwt');
    const skipUntil = new Map<number, number>([[3, 250]]);
    const npcs = [
        { index: 1, id: 122, distance: 1, reachable: true, inCombat: true },
        { index: 2, id: 122, distance: 2, reachable: false, inCombat: false },
        { index: 3, id: 122, distance: 3, reachable: true, inCombat: false },
        { index: 4, id: 122, distance: 5, reachable: true, inCombat: false },
        { index: 5, id: 122, distance: 8, reachable: true, inCombat: false },
    ];
    expect(selectUncontestedTbwtNpc(npcs, n => n.id === 122, undefined, skipUntil, 200)?.index).toBe(4);
    expect(selectUncontestedTbwtNpc(npcs, n => n.id === 122, 1, skipUntil, 200)?.index).toBe(1);
    expect(selectUncontestedTbwtNpc(npcs, n => n.id === 122, undefined, skipUntil, 250)?.index).toBe(3);

    const source = readFileSync(new URL('./quest-tbwt.ts', import.meta.url), 'utf8');
    expect(source).toContain('canSessionLootGroundItem(q.s, g)');
    expect(source).toContain('isOwnKillLootBlockedResult');
    expect(source).toContain('if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION)');
    expect(source).toContain("q.stageFrom('TBWT_FROM')");
    expect(source).toContain('if (FROM < 3)');
    expect(source).toContain('if (FROM < 4 || spearLost)');
    expect(source).toContain('await ensureFireStaff()');
    const keepKjiBlock = source.slice(source.indexOf('const keepKji = new Set(['), source.indexOf('await drop(\'pre-lubufu trim\''));
    expect(keepKjiBlock).toContain('ITEM.staffFire');
    const beforeFishingBlock = source.slice(source.indexOf('const keepFish = new Set(['), source.indexOf('await drop(\'before fishing\''));
    expect(beforeFishingBlock).toContain('ITEM.staffFire');
});

test('trioLakeKji keeps Lubufu\'s 20 karambwanji after the paste, and counts the ones with no slot', async () => {
    const { trioLakeKji } = await import('./quest-tbwt');
    // A loaded vessel and no empty one: net, pasted bones, sandwich, banana rum, loaded vessel, coins, glory and the
    // melee weapon that the fire staff moved into the pack leave 20 slots.
    expect(trioLakeKji({ hasVessel: false, pasted: false, kji: 0, invLength: 9 })).toEqual({ need: 20, noRoom: 0 });
    expect(trioLakeKji({ hasVessel: false, pasted: true, kji: 0, invLength: 8 })).toEqual({ need: 20, noRoom: 0 });
    expect(trioLakeKji({ hasVessel: false, pasted: true, kji: 12, invLength: 20 })).toEqual({ need: 20, noRoom: 0 });
    expect(trioLakeKji({ hasVessel: false, pasted: true, kji: 0, invLength: 9 })).toEqual({ need: 20, noRoom: 1 });
    expect(trioLakeKji({ hasVessel: true, pasted: false, kji: 0, invLength: 20 })).toEqual({ need: 1, noRoom: 0 });
    expect(trioLakeKji({ hasVessel: true, pasted: true, kji: 0, invLength: 28 })).toEqual({ need: 0, noRoom: 0 });
});

test('both Tamayu hunts stop talking on entry and wait through the locked scene for the correct return', async () => {
    const { watchTamayuHunt } = await import('./quest-tbwt');
    for (const first of [true, false]) {
        let talks = 0, scenes = 0, assessed = false, open = false;
        let player = { worldX: 2844, worldZ: 3042 };
        const q = {
            pos: () => player, dialogOpen: () => open,
            talk: async (_label: string, _name: RegExp, _opts: RegExp[], entered: () => boolean) => {
                talks++;
                expect(entered()).toBe(false);
                player = { worldX: 2520, worldZ: 4568 };
                expect(entered()).toBe(true);
            },
            converse: async (_opts: RegExp[], returned: () => boolean) => {
                scenes++;
                for (let i = 0; i < (first ? 25 : 28); i++) {
                    if (!first && i === 15) player.worldX = 2537;
                    expect(returned()).toBe(false);
                }
                player = { worldX: 2848, worldZ: 3044 };
                expect(returned()).toBe(false);
                if (first) assessed = true;
                else player.worldZ = 3039;
                open = true;
                expect(returned()).toBe(false);
                open = false;
                return returned();
            },
            fail: async (why: string) => { throw Error(why); },
        };
        await watchTamayuHunt(q as Parameters<typeof watchTamayuHunt>[0], first ? () => assessed : undefined);
        expect([talks, scenes]).toEqual([1, 1]);
    }
});

test('a hobgoblin spear log line names the loot guard verdict, the distance and the account tile', async () => {
    const { tbwtDropLine } = await import('./quest-tbwt');
    const g = { id: 1241, x: 2908, z: 3287, distance: 3 };
    expect(tbwtDropLine(g, 629, false, { x: 2906, z: 3289 })).toBe('[TBWT_DROP] id=1241 at=2908,3287 tick=629 dist=3 me=2906,3289 own=false');
    expect(tbwtDropLine(g, 1907, true, { x: 2909, z: 3293 })).toBe('[TBWT_DROP] id=1241 at=2908,3287 tick=1907 dist=3 me=2909,3293 own=true');
    const source = readFileSync(new URL('./quest-tbwt.ts', import.meta.url), 'utf8');
    expect(source).toContain('console.log(tbwtDropLine(g, q.T(), canLootDrop(g), { x: x(), z: z() }));');
});

test('the hobgoblin target choice keeps the living fight over a nearer free hobgoblin and skips dead ones', async () => {
    const { selectUncontestedTbwtNpc, TBWT_PENINSULA_HOBS } = await import('./quest-tbwt');
    const hob = (index: number, distance: number, inCombat: boolean, hp: number | null = 29) => ({ index, id: 122, distance, reachable: true, inCombat, hp });
    const none = new Map<number, number>();
    expect(selectUncontestedTbwtNpc([hob(1, 3, true), hob(2, 1, false)], n => n.id === 122, 1, none, 10)?.index).toBe(1);
    expect(selectUncontestedTbwtNpc([hob(1, 3, true, 0), hob(2, 1, false)], n => n.id === 122, 1, none, 10)?.index).toBe(2);
    expect(selectUncontestedTbwtNpc([hob(2, 1, false, 0), hob(3, 4, false, null)], n => n.id === 122, undefined, none, 10)?.index).toBe(3);
    // maps/m45_50.jm2 and m45_51.jm2: each peninsula spawn is inside the 20-tile target range of the site tile.
    const spawns = [[2905, 3295], [2906, 3288], [2908, 3291], [2909, 3282], [2909, 3285], [2912, 3279], [2915, 3273], [2917, 3269], [2920, 3266]];
    expect(Math.max(...spawns.map(([x, z]) => Math.max(Math.abs(x! - TBWT_PENINSULA_HOBS.x), Math.abs(z! - TBWT_PENINSULA_HOBS.z))))).toBe(15);
});

test('the jogre fight wields the melee weapon that the sweep took (HaggisIron plan-66: adamant sword, staff of fire worn)', () => {
 const lv = () => 99;
 // Staff of fire (1387) and shortbow (841) are not melee weapons; the adamant sword (1287) in the pack is.
 expect(tbwtMeleeChoice([{ id: 1287, count: 1 }, { id: 841 }], [{ id: 1387 }], lv)).toBe(1287);
 expect(tbwtMeleeChoice([], [{ id: 1333 }], lv)).toBe('worn');
 expect(tbwtMeleeChoice([{ id: 1387 }, { id: 841 }], [], lv)).toBeUndefined();
});

test('the bow swap keeps Tamayu’s poisoned spear in the pack even without a spare blade', () => {
    for (const id of [3171, 3172, 3173, 3174, 3175, 3176]) {
        const bow = [{ id: 841 }, { id: 884, count: 14 }];
        expect(tbwtMeleeChoice([{ id }, { id: 1387 }], bow, () => 99)).toBeUndefined();
        expect(tbwtMeleeChoice([{ id }, { id: 1287 }], bow, () => 99)).toBe(1287);
    }
});

test('the bow that shot the monkey leaves the hand for the next quests', async () => {
    // The scimitar in the pack, with the bow and its arrows worn.
    expect(tbwtMeleeChoice([{ id: 1329 }, { id: 1387 }], [{ id: 841 }, { id: 884, count: 9 }], () => 99)).toBe(1329);
    const done = async (shot: boolean, blade: boolean) => {
        const did: string[] = [];
        await tbwtPutBowAway(shot, async () => { did.push('blade'); return blade; }, async () => { did.push('staff'); });
        return did;
    };
    expect(await done(true, true)).toEqual(['blade']);
    expect(await done(true, false)).toEqual(['blade', 'staff']);
    // The strikes came from the staff, which stays.
    expect(await done(false, true)).toEqual([]);
});

test('the Cairn Isle climb ends only after the whole 4-tile move west', () => {
    // HaggisIron plan-66 (live): from 2795 the server moved the bot to 2793, then 2791. The old wait ended at 2793.
    expect(cairnClimbState(2795, 2793, false)).toBe('moving');
    expect(cairnClimbState(2795, 2792, false)).toBe('moving');
    expect(cairnClimbState(2795, 2791, false)).toBe('climbed');
    expect(cairnClimbState(2796, 2792, false)).toBe('climbed');
    // A fall moves the bot back to its start; the next try starts at once.
    expect(cairnClimbState(2795, 2795, true)).toBe('fell');
    expect(cairnClimbState(2795, 2795, false)).toBe('moving');
});

test('Holy Lake karambwanji deadline is loop-relative so a long hobgoblin spear streak cannot abort at tick 0', async () => {
    const { TBWT_LAKE_KJI_BUDGET_TICKS, trioLakeKjiDeadline } = await import('./quest-tbwt');
    // Reproduces 50737995614 s8: 204-kill iron spear streak (5,858t) arrived at Holy Lake at quest tick 7,425 (> old 6,500 absolute cap).
    expect(trioLakeKjiDeadline(7425)).toBe(7425 + TBWT_LAKE_KJI_BUDGET_TICKS);
    expect(trioLakeKjiDeadline(7425)).toBeGreaterThan(7425);
    expect(trioLakeKjiDeadline(0)).toBe(TBWT_LAKE_KJI_BUDGET_TICKS);
    expect(TBWT_LAKE_KJI_BUDGET_TICKS).toBeGreaterThanOrEqual(400);

    const source = readFileSync(new URL('./quest-tbwt.ts', import.meta.url), 'utf8');
    expect(source).toContain('const kjiDeadline = trioLakeKjiDeadline(kjiStart);');
    expect(source).not.toMatch(/q\.T\(\)\s*>\s*6500/);
});

test('TBWT early fire marination and post-Lubufu banana/rum helpers skip redundant Holy Lake and Musa Point detours', async () => {
    const { tbwtBuyRumBeforeLubufu, tbwtBuyRumBeforeSpear, tbwtMarinadeDrops, tbwtNeedsHolyLakeStep, tbwtPostLubufuKjiKeep, tbwtSpearTrip } = await import('./quest-tbwt');

    // Only buy rum before Lubufu when the peninsula spear loop already returned to Musa Point.
    expect(tbwtBuyRumBeforeLubufu(true)).toBe(true);
    expect(tbwtBuyRumBeforeLubufu(false)).toBe(false);

    // The customs officer takes rum: a run that sails for a spear buys it on the way back (route run 51754004912, seed 9).
    expect(tbwtBuyRumBeforeSpear({ spear: false, coins: 12_527 })).toBe(false);
    expect(tbwtBuyRumBeforeSpear({ spear: true, coins: 12_527 })).toBe(true);
    expect(tbwtBuyRumBeforeSpear({ spear: false, coins: 59 })).toBe(true);
    expect(tbwtBuyRumBeforeSpear({ spear: false, coins: 89 })).toBe(true);
    expect(tbwtBuyRumBeforeSpear({ spear: false, coins: 92 })).toBe(false);
    // The runes of a Falador Teleport take a live run straight to the hobgoblins; the other runs sail from Musa Point.
    expect(tbwtSpearTrip({ live: true, onKaramja: true, teleport: true })).toBe('straight');
    expect(tbwtSpearTrip({ live: true, onKaramja: true, teleport: false })).toBe('ship');
    expect(tbwtSpearTrip({ live: true, onKaramja: false, teleport: false })).toBe('straight');
    expect(tbwtSpearTrip({ live: false, onKaramja: true, teleport: false })).toBe('straight');

    // Keep 1 karambwanji after Lubufu until burnt jogre bones are pasted or marinated.
    expect(tbwtPostLubufuKjiKeep({ hasMarinade: false, hasJogrePaste: false })).toBe(1);
    expect(tbwtPostLubufuKjiKeep({ hasMarinade: false, hasJogrePaste: true })).toBe(0);
    expect(tbwtPostLubufuKjiKeep({ hasMarinade: true, hasJogrePaste: false })).toBe(0);

    // Step 5 (Holy Lake) is skipped only when both the 2nd vessel and pasted/marinated bones are already held.
    expect(tbwtNeedsHolyLakeStep({ hasVessel: true, hasMarinade: true, hasJogrePaste: false })).toBe(false);
    expect(tbwtNeedsHolyLakeStep({ hasVessel: true, hasMarinade: false, hasJogrePaste: true })).toBe(false);
    expect(tbwtNeedsHolyLakeStep({ hasVessel: true, hasMarinade: false, hasJogrePaste: false })).toBe(true);
    expect(tbwtNeedsHolyLakeStep({ hasVessel: false, hasMarinade: true, hasJogrePaste: false })).toBe(true);

    // The pestle and mortar leaves the pack only for the 20 karambwanji of the lake: a weapon poison needs it later.
    expect(tbwtMarinadeDrops(false)).toEqual([233]);
    expect(tbwtMarinadeDrops(true)).toEqual([303, 3150]);
});

test('a resume knows Cairn Isle, its bridge and the foot of the rocks from the shore beside them', () => {
    // Tinsay, the isle's corners, the bridge, the west side of the climbing rocks.
    for (const [x, z] of [[2764, 2977], [2758, 2975], [2764, 2990], [2771, 2980], [2780, 2979], [2791, 2979], [2790, 2982]] as const) expect(onCairnIsle(x, z)).toBe(true);
    // Where a fall off the bridge lands, the village fire, the east side of the rocks, the stepping stones.
    for (const [x, z] of [[2781, 2982], [2783, 2986], [2789, 3047], [2796, 2979], [2773, 2993], [2925, 2947]] as const) expect(onCairnIsle(x, z)).toBe(false);
});

test('a resume at Tinsay talks before it hands an item over: he takes none before he asks for it', async () => {
    const { readFileSync } = await import('node:fs');
    const tinsay = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_tbwt/scripts/tbwt_tinsay.rs2', 'utf8');
    expect(tinsay).toContain('case tbwt_seaweed_in_monkey_skin_sandwich : if (%tbwt_tinsay = ^tbwt_tinsay_fetch_seaweedsandwich) @tbwt_tinsay_give_seaweedsandwich;');
    const source = readFileSync(new URL('./quest-tbwt.ts', import.meta.url), 'utf8');
    for (const [step, give, request] of [['tinsaySandwich', 'tinsay sandwich', 'seaweed in monkey skin sandwich'], ['tinsayBones', 'tinsay bones', 'marinated in karambwanji']] as const) {
        const ask = source.indexOf(`if (late === TBWT_LATE.${step}) await tinsayAsks(/${request}/i);`);
        expect(ask).toBeGreaterThan(0);
        expect(source.indexOf(`await give('${give}'`)).toBeGreaterThan(ask);
        expect(tinsay.toLowerCase()).toContain(`have you found my ${step === 'tinsayBones' ? 'burnt jogre bones ' : ''}${request} yet?`);
    }
});
