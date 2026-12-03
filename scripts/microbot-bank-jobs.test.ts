import{test,expect}from'bun:test';
import{fittingBankBatch,lavaGateTurn,lavaFishingSession,validateBankJob,fishingProtectionSession,runBankJob,runBankProfile,type BankJob}from'./microbot-bank-jobs';
import{xpForLevel,levelForXp}from'../packages/planner/src/curve';
test('bank refill sizes use native occupied slots rather than aggregate item counts',()=>{
 const stackable=(id:number)=>[995,554,561].includes(id);
 expect(fittingBankBatch({2357:1,1607:1},[1592],30,28,stackable)).toBe(13);
 expect(fittingBankBatch({1739:1,995:20},[],30,28,stackable)).toBe(27);
 expect(fittingBankBatch({440:1,453:8,554:4,561:1},[],3,28,stackable)).toBe(2);
 expect(fittingBankBatch({1783:1,1781:1},[],20,27,stackable)).toBe(13);
 expect(fittingBankBatch({2357:1,1607:1},[1592],1,2,stackable)).toBe(0);
 expect(fittingBankBatch({1889:1},[],28,28,stackable,{1891:1,1887:1})).toBe(14);
 expect(fittingBankBatch({2357:1,1607:1},[1592],1000000000,28,stackable)).toBe(13);
});
test('bank route cannot spend its reserved return budget as production time',()=>{
 const job:BankJob={family:'tanning',recipe:'soft',target:3,batch:1,cap:200,returnTicks:50,members:true};
 expect(()=>validateBankJob(job)).not.toThrow();
 for(const change of [{cap:50},{target:0},{batch:-1},{returnTicks:0},{reserve:-1},{bank:{x:1.5,z:2,level:0}},{family:'eval'}])expect(()=>validateBankJob({...job,...change}as BankJob)).toThrow();
});

function preflightFixture(stock:Record<number,number>,inputs:Record<number,number>={436:1,438:1},tools:number[]=[2347],known=true){
 let tick=0,generation=1,open=true,calls=0;
 const stored=new Map(Object.entries(stock).map(([id,n])=>[Number(id),n])),pack:{id:number;name:string;count:number;slot:number}[]=[],withdrawals:{id:number;count:number}[]=[],listeners=new Set<()=>void>();
 const rows=()=>[...stored].filter(([,count])=>count>0).map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const player={name:'BankPreflightFixture',lifeId:1,level:0,worldX:3185,worldZ:3436},bank={x:3185,z:3436,level:0};
 const s:any={name:player.name,tick:()=>tick,ended:new Promise(()=>{}),onTick:(f:()=>void)=>{listeners.add(f);return()=>listeners.delete(f);},bankObservation:()=>known&&open?{generation,items:rows()}:null,client:{objType:()=>({stackable:false})},
  sdk:{getInventory:()=>pack,getSkill:()=>({level:99,baseLevel:99}),getState:()=>({player,inventory:pack,bank:{isOpen:open,items:open?rows():[]},interface:{isOpen:false},dialog:{isOpen:false}}),sendCloseModal:async()=>{}},
  bot:{openBank:async()=>{open=true;generation++;return{success:known};},closeBank:async()=>{open=false;},withdrawItem:async(item:{id:number},n:number)=>{withdrawals.push({id:item.id,count:n});stored.set(item.id,(stored.get(item.id)??0)-n);generation++;for(let i=0;i<n;i++)pack.push({id:item.id,name:'item-'+item.id,count:1,slot:pack.length});},depositItem:async(item:{id:number})=>{const n=pack.filter(i=>i.id===item.id).reduce((a,i)=>a+i.count,0);stored.set(item.id,(stored.get(item.id)??0)+n);for(let i=pack.length-1;i>=0;i--)if(pack[i]!.id===item.id)pack.splice(i,1);generation++;return{success:true};}}};
 const p:BankProfile={bank,site:bank,inputs,tools,outputs:[2349],run:async(n)=>{calls++;for(const[id,units]of Object.entries(inputs))for(let i=0;i<units*n;i++){const at=pack.findIndex(item=>item.id===Number(id));if(at<0)throw Error('fixture production input absent');pack.splice(at,1);}for(let i=0;i<n;i++)pack.push({id:2349,name:'item-2349',count:1,slot:pack.length});}};
 const j={family:'smelting',recipe:'bronze',target:2,batch:2,cap:200,returnTicks:50,members:false};
 const timer=setInterval(()=>{tick++;for(const f of [...listeners])f();},1);
 return{s,p,j,stored,withdrawals,calls:()=>calls,close:()=>clearInterval(timer)};
}

test('bank preflight reports the missing second input before withdrawing any tool or ingredient',async()=>{
 const f=preflightFixture({436:2,2347:1});
 try{const r=await runBankProfile(f.s,f.j,f.p);expect(f.withdrawals).toEqual([]);expect(f.calls()).toBe(0);expect(r.completed).toBe(0);expect(r.ok).toBe(false);expect(r.preparation).toMatchObject({status:'short',amount:2,shortfalls:{438:2},missingTools:[]});expect(f.stored.get(436)).toBe(2);}finally{f.close();}
});

test('bank preflight distinguishes an observed empty bank from an unavailable observation',async()=>{
 for(const known of[true,false]){const f=preflightFixture({},undefined,undefined,known);
  try{const r=await runBankProfile(f.s,f.j,f.p);expect(f.withdrawals).toEqual([]);expect(f.calls()).toBe(0);expect(r.ok).toBe(false);if(known)expect(r.preparation).toMatchObject({status:'short',shortfalls:{436:2,438:2},missingTools:[2347]});else{expect(r.preparation).toEqual({status:'unknown'});expect(r.failure).toContain('fresh bank unavailable');}}finally{f.close();}}
});

test('whole-order shortages permit a complete batch but never mark an unmet finite target complete',async()=>{
 const f=preflightFixture({436:2,438:2,2347:1});f.j.target=4;
 const run=f.p.run;f.p.run=async(...args)=>{expect(f.withdrawals.reduce((n,i)=>n+i.count,0)).toBe(5);return run(...args);};
 try{const r=await runBankProfile(f.s,f.j,f.p);expect(r.completed).toBe(2);expect(r.trips).toBe(1);expect(r.banked[2349]).toBe(2);expect(r.ok).toBe(false);expect(f.calls()).toBe(1);expect(r.preparation).toMatchObject({status:'short',amount:2,shortfalls:{436:2,438:2}});}finally{f.close();}
});

test('bank preflight aggregates retained tools with consumed inputs and preserves the reserve',async()=>{
 for(const stock of[3,4]){const f=preflightFixture({436:stock},{436:1},[436,436]);const j={...f.j,reserve:1};
  try{const r=await runBankProfile(f.s,j,f.p);expect(r.ok).toBe(stock===4);expect(f.calls()).toBe(stock===4?1:0);expect(f.withdrawals).toEqual(stock===4?[{id:436,count:3}]:[]);expect(f.stored.get(436)).toBe(stock===4?2:3);expect(r.preparation).toMatchObject(stock===4?{status:'ready',amount:2,shortfalls:{}}:{status:'short',amount:2,shortfalls:{436:1}});}finally{f.close();}}
});

function cookingLevelFixture(outcomes:boolean[],stock:number,wine=false){
 let tick=0,generation=1,open=true,xp=wine?xpForLevel(35):0,calls=0,processed=0;
 const raw=wine?1987:2138,product=wine?1993:2140,burnt=wine?1991:2144;
 const stored=new Map<number,number>([[raw,stock],...wine?[[1937,stock]as[number,number]]:[]]);
 const pack:{id:number;name:string;count:number;slot:number}[]=[],listeners=new Set<()=>void>();
 const rows=()=>[...stored].map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const player={name:'CookingGoalFixture',lifeId:1,level:0,worldX:3185,worldZ:3436};
 const s:any={name:player.name,tick:()=>tick,ended:new Promise(()=>{}),onTick:(f:()=>void)=>{listeners.add(f);return()=>listeners.delete(f);},bankObservation:()=>open?{generation,items:rows()}:null,
  sdk:{getInventory:()=>pack,getSkill:(name:string)=>name==='Cooking'?{level:99,baseLevel:levelForXp(xp)}:{level:99,baseLevel:99},getState:()=>({player,inventory:pack,bank:{isOpen:open,items:open?rows():[]},interface:{isOpen:false},dialog:{isOpen:false}}),sendCloseModal:async()=>{}},client:{objType:()=>({stackable:false})},
  bot:{openBank:async()=>{open=true;generation++;return{success:true};},closeBank:async()=>{open=false;},withdrawItem:async(item:{id:number},n:number)=>{stored.set(item.id,stored.get(item.id)!-n);generation++;for(let i=0;i<n;i++)pack.push({id:item.id,name:'item-'+item.id,count:1,slot:pack.length});},depositItem:async(item:{id:number})=>{const n=pack.filter(i=>i.id===item.id).reduce((a,i)=>a+i.count,0);stored.set(item.id,(stored.get(item.id)??0)+n);for(let i=pack.length-1;i>=0;i--)if(pack[i]!.id===item.id)pack.splice(i,1);generation++;return{success:true};}}};
 const bank={x:player.worldX,z:player.worldZ,level:0};
 const inputs:Record<number,number>={[raw]:1};if(wine)inputs[1937]=1;
 const p:BankProfile={bank,site:bank,inputs,tools:[],outputs:[product,burnt],run:async(n)=>{
  calls++;
  if(wine){if((stored.get(raw)??0)<n||(stored.get(1937)??0)<n)throw Error('wine inputs short of order and reserve');stored.set(raw,stored.get(raw)!-n);stored.set(1937,stored.get(1937)!-n);}
  for(let i=0;i<n;i++){const good=outcomes[processed++]??false,id=good?product:burnt;if(good)xp+=wine?5000:750;
   if(wine)stored.set(id,(stored.get(id)??0)+1);else{const slot=pack.findIndex(item=>item.id===raw);pack.splice(slot,1);pack.push({id,name:'item-'+id,count:1,slot:pack.length});}}
  generation++;
 }};
 const j:BankJob={family:wine?'wine':'cooking',recipe:wine?'wine':'cooking_generic_chicken',target:wine?1:Math.ceil(xpForLevel(15)/750),targetLevel:wine?36:15,batch:13,cap:200,returnTicks:50,members:false};
 const timer=setInterval(()=>{tick++;for(const f of [...listeners])f();},1);
 return{s,p,j,stored,calls:()=>calls,level:()=>levelForXp(xp),close:()=>clearInterval(timer)};
}

test('cooking replaces burnt estimates until the observed base level unlocks the next recipe',async()=>{
 for(const burn of[false,true]){const outcomes=Array(8).fill(true);if(burn)outcomes[0]=false;const f=cookingLevelFixture(outcomes,8);
  try{const r=await runBankProfile(f.s,f.j,f.p);expect(r.ok).toBe(true);expect(f.level()).toBeGreaterThanOrEqual(15);expect(r.completed).toBe(f.j.target+Number(burn));expect(f.calls()).toBe(burn?2:1);expect(r.banked[2144]??0).toBe(Number(burn));expect(r.atBank).toBe(true);}finally{f.close();}}
});

test('exhausted cooking stock reports failure below its base-level target despite the estimated count',async()=>{
 const f=cookingLevelFixture([false,true,true],3);
 try{const r=await runBankProfile(f.s,f.j,f.p);expect(r.completed).toBe(f.j.target);expect(r.ok).toBe(false);expect(f.level()).toBeLessThan(15);expect(r.failure).toContain('stock short');expect(r.atBank).toBe(true);expect(f.stored.get(2138)).toBe(0);}finally{f.close();}
});

test('wine training retries reconciled bad wine and fails when replacement ingredients are absent',async()=>{
 for(const stock of[1,2]){const f=cookingLevelFixture([false,true],stock,true);
  try{const r=await runBankProfile(f.s,f.j,f.p);expect(r.ok).toBe(stock===2);expect(r.banked[1991]).toBe(1);expect(r.banked[1993]??0).toBe(stock===2?1:0);expect(f.level()>=36).toBe(stock===2);expect(r.atBank).toBe(true);if(stock===1)expect(r.failure).toContain('inputs short');}finally{f.close();}}
});

test('external bank profiles reject invented native items and invalid counts before session access',async()=>{
 const j={family:'merchant',recipe:'1205',target:2,batch:1,cap:200,returnTicks:50,members:true},p={inputs:{1205:1},outputs:[995],tools:[],bank:{x:3269,z:3167,level:0},site:{x:3314,z:3180,level:0},run:async()=>1};
 await expect(runBankProfile(null as any,j,{...p,inputs:{999999:1}})).rejects.toThrow('native item unknown');
 await expect(runBankProfile(null as any,j,{...p,inputs:{1205:-1}})).rejects.toThrow('count invalid');
 await expect(runBankProfile(null as any,j,{...p,capacityOutputs:{995:-1}})).rejects.toThrow('count invalid');
 await expect(runBankProfile(null as any,j,{...p,site:{x:1,z:2,level:4}})).rejects.toThrow('tile invalid');
});

test('a teleport followed by exhausted return budget cannot retain a stale bank flag',async()=>{
 let tick=0,bankOpen=true,player={name:'Owned',lifeId:1,level:0,worldX:3185,worldZ:3436};const s:any={name:'Owned',tick:()=>tick,ended:new Promise(()=>{}),client:{objType:()=>({stackable:true})},bankObservation:()=>({generation:1,items:[]}),onTick:(cb:()=>void)=>{let active=true;const next=()=>queueMicrotask(()=>{if(active){tick++;cb();next();}});next();return()=>{active=false;};},sdk:{getState:()=>({player,bank:{isOpen:bankOpen,items:[]},interface:{isOpen:false},dialog:{isOpen:false}}),getInventory:()=>[],getSkill:()=>({level:99}),sendCloseModal:async()=>{}},bot:{closeBank:async()=>{bankOpen=false;}}};
 const bank={x:3185,z:3436,level:0},result=await runBankProfile(s,{family:'magic-teleport',recipe:'varrock',target:1,batch:1,cap:100,returnTicks:50,members:true},{bank,site:bank,inputs:{},tools:[],outputs:[],run:async()=>{player={...player,worldX:3213,worldZ:3424};tick=101;return 1;}});
 expect(result.completed).toBe(1);expect(result.ok).toBe(false);expect(result.atBank).toBe(false);expect(result.failure).toContain('stopped before travel');
});

test('a replaced life at the same bank cannot authorize cleanup on the new life',async()=>{
 let tick=0,open=true;const player={name:'Owned',lifeId:1,level:0,worldX:3185,worldZ:3436},s:any={name:'Owned',tick:()=>tick,ended:new Promise(()=>{}),client:{objType:()=>({stackable:true})},bankObservation:()=>({generation:1,items:[]}),onTick:(cb:()=>void)=>{let active=true;const next=()=>queueMicrotask(()=>{if(active){tick++;cb();next();}});next();return()=>{active=false;};},sdk:{getState:()=>({player,bank:{isOpen:open,items:[]},interface:{isOpen:false},dialog:{isOpen:false}}),getInventory:()=>[],getSkill:()=>({level:99}),sendCloseModal:async()=>{}},bot:{closeBank:async()=>{open=false;}}};
 const bank={x:3185,z:3436,level:0},result=await runBankProfile(s,{family:'magic-teleport',recipe:'varrock',target:1,batch:1,cap:100,returnTicks:50,members:true},{bank,site:bank,inputs:{},tools:[],outputs:[],run:async()=>{player.lifeId=2;return 1;}});
 expect(result.ok).toBe(false);expect(result.atBank).toBe(false);
});

test('unknown market escrow preserves carried lot evidence instead of banking it',async()=>{
 let open=true,generation=1,stock=10,withdrawals=0,closes=0,modalCloses=0,unknown=false;const held:any[]=[],player={name:'Owned',lifeId:1,level:0,worldX:3185,worldZ:3436};const s:any={name:'Owned',tick:()=>0,ended:new Promise(()=>{}),client:{objType:()=>({stackable:false})},bankObservation:()=>open?{generation,items:[{id:1511,count:stock}]}:null,onTick:()=>()=>{},sdk:{getState:()=>({player,bank:{isOpen:open,items:open?[{id:1511,count:stock}]:[]},interface:{isOpen:false},dialog:{isOpen:false}}),getInventory:()=>held,getSkill:()=>({level:99}),sendCloseModal:async()=>{modalCloses++;}},bot:{closeBank:async()=>{open=false;closes++;},withdrawItem:async(_:unknown,n:number)=>{withdrawals++;stock-=n;generation++;for(let i=0;i<n;i++)held.push({id:1511,count:1,slot:i});},depositItem:async()=>{throw Error('must preserve unknown escrow evidence');}}};
 const bank={x:3185,z:3436,level:0},r=await runBankProfile(s,{family:'ge-sale-lot',recipe:'logs',target:1,batch:1,cap:1000,returnTicks:100,members:true},{bank,site:bank,inputs:{1511:3},tools:[],outputs:[995,1511],deferBankRecovery:()=>unknown,run:async()=>{player.worldX=3181;player.worldZ=3448;unknown=true;throw Error('placement outcome unknown');}});
 expect(r.ok).toBe(false);expect(r.recoveryDeferred).toBe(true);expect(r.atBank).toBe(false);expect(held.reduce((n,i)=>n+i.count,0)).toBe(3);expect(stock).toBe(7);expect(withdrawals).toBe(1);expect(closes).toBe(1);expect(modalCloses).toBe(0);
});
import {shiloFishingJob,shiloFishingSession,type BankProfile} from './microbot-bank-jobs';

function shiloFixture(){
 const player={worldX:2852,worldZ:2955,level:0,lifeId:1,respawnCount:0,isDead:false},hp={level:99,baseLevel:99},prayers={prayerPoints:99,activePrayers:Array(18).fill(false)},client:any={membersAccount:1,ingame:true,ifType:()=>({colour:0x00f800}),executeBotAction:()=>{}};let tick=0,inputs=0;
 const s:any={name:'shilounit',client,tick:()=>tick,ended:new Promise(()=>{}),sdk:{getState:()=>({player,prayers,autoRetaliateEnabled:false}),getSkill:(name:string)=>name==='Hitpoints'?hp:{level:99,baseLevel:99},getStateAge:()=>0,sendWalk:async()=>{inputs++;return{success:true};}},direct:async()=>{inputs++;return{success:true};}};
 const j:BankJob={family:'fishing',recipe:'karambwanji',target:2,batch:1,cap:3000,returnTicks:800,members:true,bank:{x:2852,z:2955,level:0},site:{x:2806,z:3009,level:0}};
 return{s,j,player,hp,prayers,client,inputs:()=>inputs,advance:(n:number)=>{tick+=n;}};
}
test('only exact configured Shilo fishing selects the stockade adapter',()=>{const f=shiloFixture();expect(shiloFishingJob(f.j)).toBe(true);expect(shiloFishingJob({...f.j,recipe:'karambwan'})).toBe(true);for(const recipe of['fly','riverBait'])expect(shiloFishingJob({...f.j,recipe,site:{x:2855,z:2972,level:0}})).toBe(false);for(const bank of[undefined,{x:2851,z:2955,level:0},{x:2809,z:3441,level:0}])expect(shiloFishingJob({...f.j,bank})).toBe(false);});
test('Shilo fishing hooks cross out before fishing and return inside before bank handoff',async()=>{
 const f=shiloFixture(),events:string[]=[];const scoped=await shiloFishingSession(f.s,f.j,()=>false,((s:any)=>({outbound:async()=>{events.push('wood-metal-cart-out');f.player.worldX=2880;},walkNative:async(to:any)=>{events.push('pond');f.player.worldX=to.x;f.player.worldZ=to.z;},returnVillage:async()=>{events.push('cart-metal-wood-return');f.player.worldX=2852;f.player.worldZ=2955;},pending:()=>false}))as any);
 const p:BankProfile={bank:f.j.bank!,site:f.j.site!,inputs:{},tools:[303],outputs:[3150],run:async()=>{events.push('fish');return 1;}};scoped.attach(p);await p.prepare!(()=>false);expect(await p.run(1,500,()=>false)).toBe(1);expect(events).toEqual(['wood-metal-cart-out','pond','fish','cart-metal-wood-return']);expect(p.deferBankRecovery!()).toBe(false);expect(f.player.worldX).toBe(2852);
});
test('unknown stockade crossing parks without repeating it or authorizing generic bank travel',async()=>{const f=shiloFixture();let returns=0,pending=false;const scoped=await shiloFishingSession(f.s,f.j,()=>false,(()=>({outbound:async()=>{pending=true;throw Error('lost transition');},returnVillage:async()=>{returns++;},pending:()=>pending}))as any),p:BankProfile={bank:f.j.bank!,site:f.j.site!,inputs:{},tools:[],outputs:[],run:async()=>{throw Error('must not fish');}};scoped.attach(p);await expect(p.prepare!(()=>false)).rejects.toThrow('unresolved');expect(returns).toBe(0);expect(p.deferBankRecovery!()).toBe(true);});
test('Shilo scoped session pins scalar health and input ownership across awaited factory setup',async()=>{for(const mode of['owner','client','life','hp']as const){const f=shiloFixture(),scoped=await shiloFishingSession(f.s,f.j,()=>false,(()=>({pending:()=>false}))as any);if(mode==='owner')f.client.executeBotAction=()=>{};if(mode==='client')f.s.client={...f.client};if(mode==='life')f.player.lifeId++;if(mode==='hp')f.hp.level--;expect(()=>scoped.session.sdk.sendWalk(1,1)).toThrow('original owner');expect(f.inputs()).toBe(0);}});
test('Shilo quest/prayer/control admission refuses before any transition',async()=>{for(const mode of['quest','prayer','active','health']as const){const f=shiloFixture();if(mode==='quest')f.client.ifType=()=>({colour:0xf80000});if(mode==='prayer')f.prayers.prayerPoints=39;if(mode==='active')f.prayers.activePrayers[14]=true;if(mode==='health')f.hp.level=98;await expect(shiloFishingSession(f.s,f.j)).rejects.toThrow('requires');expect(f.inputs()).toBe(0);}});

test('inside Shilo fly and bait jobs reach the generic profile without stockade Prayer/member admission',async()=>{for(const recipe of['fly','riverBait']){const f=shiloFixture(),state=f.s.sdk.getState;f.prayers.prayerPoints=0;f.prayers.activePrayers[14]=true;f.client.membersAccount=0;f.client.ifType=()=>({colour:0xf80000});f.s.onTick=()=>()=>{};f.s.bot={closeBank:async()=>{}};f.s.sdk.sendCloseModal=async()=>{};f.s.bankObservation=()=>({generation:1,items:[]});f.s.sdk.getInventory=()=>[];f.s.sdk.getState=()=>({...state(),bank:{isOpen:true,items:[]},interface:{isOpen:false},dialog:{isOpen:false}});const result=await runBankJob(f.s,{...f.j,recipe,site:{x:2855,z:2972,level:0},members:false,cap:300,returnTicks:50},()=>true);expect(result.ok).toBe(false);expect(result.failure).toContain('stopped before travel');expect(f.inputs()).toBe(0);}});


function protectedFixture(){let tick=0,requested=false;const actions:any[]=[],player={worldX:2449,worldZ:3482,level:1,lifeId:1,respawnCount:0,isDead:false},hp={level:99,baseLevel:99},prayers={prayerLevel:99,prayerPoints:99,activePrayers:Array(15).fill(false)},pack:any[]=[{id:3157,count:1,slot:0,name:'Karambwan vessel',optionsWithIndex:[]},{id:2434,count:1,slot:1,name:'Prayer potion(4)',optionsWithIndex:[{text:'Drink',opIndex:1}]}],messages:any[]=[],client:any={membersAccount:1,selfSlot:1,executeBotAction:()=>({success:true})};const sdk:any={config:{host:'localhost',port:19081},getState:()=>({inGame:true,tick,player,inventory:pack,nearbyNpcs:[{id:1176,index:8}],nearbyPlayers:[],equipment:[],skills:[{name:'Prayer',level:prayers.prayerPoints,baseLevel:99,experience:0},{name:'Hitpoints',level:hp.level,baseLevel:99,experience:0}],prayers,gameMessages:messages,autoRetaliateEnabled:false,shop:{isOpen:false},trade:{isOpen:false},bank:{isOpen:false},interface:{isOpen:false},dialog:{isOpen:false,options:[]}}),getStateAge:()=>0,getInventory:()=>pack,getSkill:(name:string)=>name==='Hitpoints'?hp:{level:prayers.prayerPoints,baseLevel:99},getEquipment:()=>[],sendTogglePrayer:async(index:number)=>{actions.push({type:'togglePrayer',index});prayers.activePrayers[index]=!prayers.activePrayers[index];return{success:true};},sendInteractNpc:async(index:number)=>{actions.push({type:'interactNpc',index});return{success:true};}},s:any={name:'protectedfish',client,sdk,tick:()=>tick,ended:new Promise(()=>{}),onTick:(cb:()=>void)=>{let live=true;const step=()=>queueMicrotask(()=>{if(live){tick++;cb();step();}});step();return()=>{live=false;};},direct:async(a:any)=>{actions.push(a);if(a.type==='useInventoryItem'){const row=pack.find(i=>i.slot===a.slot);const prior=row.id,next:Record<number,number>={2434:139,139:141,141:143,143:229},left:Record<number,number>={2434:3,139:2,141:1,143:0};row.id=next[prior]??229;tick++;prayers.prayerPoints=Math.min(99,prayers.prayerPoints+31);messages.push({type:0,sender:'',fromSelf:false,observationId:messages.length+1,tick,text:left[prior]===0?'You have finished your potion.':`You have ${left[prior]} dose${left[prior]===1?'':'s'} of potion left.`});}return{success:true};}};const j:BankJob={family:'fishing',recipe:'karambwan',target:2,batch:1,cap:2200,returnTicks:100,members:true,reserve:1,bank:{x:2449,z:3482,level:1},site:{x:2899,z:3118,level:0},fishingProtection:{prayer:14,potionsPerUnit:1,maximumDoses:8}},profile:BankProfile={bank:j.bank!,site:j.site!,inputs:{3150:3},tools:[3157],outputs:[3142],run:async()=>1};return{s,j,profile,player,hp,prayers,pack,actions,client,messages,request:()=>requested,stop:()=>{requested=true;},tick:()=>tick,advance:(n:number)=>{tick+=n;}};}
test('fishing protection is opt-in, finite and separate from Shilo crossing ownership',()=>{const f=protectedFixture();expect(()=>validateBankJob(f.j)).not.toThrow();for(const change of [{prayer:13},{potionsPerUnit:0},{potionsPerUnit:4},{potionsPerUnit:1.5},{maximumDoses:0},{maximumDoses:41}])expect(()=>validateBankJob({...f.j,fishingProtection:{...f.j.fishingProtection!,...change}}as BankJob)).toThrow();expect(()=>validateBankJob({...f.j,family:'tanning',recipe:'soft'})).toThrow();expect(()=>validateBankJob({...f.j,bank:{x:2852,z:2955,level:0}})).toThrow('owns');});
test('protected fishing reuses preparation and exact paid care before walk, restores at final bank',async()=>{const f=protectedFixture(),p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);expect(f.profile.inputs[2434]).toBe(1);expect(f.profile.outputs).toEqual(expect.arrayContaining([2434,139,141,143,229]));await f.profile.prepare!(()=>false);expect(f.actions.map(a=>a.type)).toEqual(['togglePrayer']);Object.assign(f.player,{worldX:2908,worldZ:3096,level:0});f.prayers.prayerPoints=39;const before=f.tick();await p.session.direct({type:'walkTo',x:2908,z:3094,reason:'test'});expect(f.actions.map(a=>a.type)).toEqual(['togglePrayer','useInventoryItem','walkTo']);expect(f.tick()-before).toBeGreaterThanOrEqual(4);expect(f.pack.find(i=>i.slot===1)!.id).toBe(139);Object.assign(f.player,{worldX:2449,worldZ:3482,level:1});const done=await p.finish({ok:true,atBank:true,failure:'-'});expect(done).toMatchObject({ok:true,prayerRestored:true,doses:1,prayerStateUncertain:false});expect(done.potionReceipts[0].delta).toEqual({2434:-1,139:1});expect(f.prayers.activePrayers[14]).toBe(false);});
test('return prayer reserve refuses an unfunded outbound route before toggle or potion',async()=>{const f=protectedFixture();f.j.returnTicks=600;f.pack.splice(1);const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await expect(f.profile.prepare!(()=>false)).rejects.toThrow('return reserve short');expect(f.actions).toEqual([]);});
test('ordinary stop prevents new fish but permits owned return walk and final bank prayer restoration',async()=>{const f=protectedFixture(),p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await f.profile.prepare!(()=>false);f.stop();expect(p.stop()).toBe(true);await expect(p.session.sdk.sendInteractNpc(8,1)).rejects.toThrow('stopped before production');await p.session.direct({type:'walkTo',x:2449,z:3482,reason:'owned return'});expect((await p.finish({ok:false,atBank:true,failure:'stopped'})).prayerRestored).toBe(true);expect(f.actions.some(a=>a.type==='interactNpc')).toBe(false);});
test('unknown protection transition and foreign executor park all further protected inputs',async()=>{for(const mode of ['unknown','owner','life','health']){const f=protectedFixture();if(mode==='unknown')f.s.sdk.sendTogglePrayer=async()=>{f.actions.push({type:'unknown-toggle'});return{success:true};};const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);if(mode==='unknown'){await expect(f.profile.prepare!(()=>false)).rejects.toThrow('transition unobserved');}else{await f.profile.prepare!(()=>false);if(mode==='owner')f.client.executeBotAction=()=>({success:true});if(mode==='life')f.player.lifeId++;if(mode==='health')f.hp.level=98;}const n=f.actions.length;expect(f.profile.deferBankRecovery!()).toBe(true);await expect(p.session.direct({type:'walkTo',x:1,z:1,reason:'foreign'})).rejects.toThrow();await p.finish({ok:false,atBank:true,failure:'unsafe'});expect(f.actions).toHaveLength(n);}});


test('care window renewal preserves global dose budget and exact remaining partial potion',async()=>{const f=protectedFixture();f.j.cap=5000;f.j.fishingProtection!.maximumDoses=2;const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await f.profile.prepare!(()=>false);Object.assign(f.player,{worldX:2908,worldZ:3096,level:0});f.prayers.prayerPoints=39;await p.session.direct({type:'walkTo',x:1,z:1,reason:'care1'});f.advance(990);f.prayers.prayerPoints=39;await p.session.direct({type:'walkTo',x:1,z:1,reason:'care2'});f.advance(990);f.prayers.prayerPoints=39;await p.session.direct({type:'walkTo',x:1,z:1,reason:'bounded'});expect(f.actions.filter(a=>a.type==='useInventoryItem')).toHaveLength(2);expect(f.pack[1]!.id).toBe(141);Object.assign(f.player,{worldX:2449,worldZ:3482,level:1});expect((await p.finish({ok:true,atBank:true,failure:'-'})).doses).toBe(2);});
test('unknown potion receipt parks before movement and restoration without a repeated dose',async()=>{const f=protectedFixture(),send=f.s.direct;f.s.direct=async(a:any)=>a.type==='useInventoryItem'?(f.actions.push(a),{success:true}):send(a);const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await f.profile.prepare!(()=>false);Object.assign(f.player,{worldX:2908,worldZ:3096,level:0});f.prayers.prayerPoints=39;await expect(p.session.direct({type:'walkTo',x:1,z:1,reason:'care'})).rejects.toThrow();expect(f.actions.filter(a=>a.type==='useInventoryItem')).toHaveLength(1);expect(f.actions.some(a=>a.type==='walkTo')).toBe(false);expect(f.profile.deferBankRecovery!()).toBe(true);const n=f.actions.length;await p.finish({ok:false,atBank:false,failure:'unknown'});expect(f.actions).toHaveLength(n);});


test('ordinary stop during a known dose permits settlement and return but never starts another fish',async()=>{const f=protectedFixture(),send=f.s.direct;f.s.direct=async(a:any)=>{const r=await send(a);if(a.type==='useInventoryItem')f.stop();return r;};const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await f.profile.prepare!(()=>false);Object.assign(f.player,{worldX:2908,worldZ:3096,level:0});f.prayers.prayerPoints=39;await p.session.direct({type:'walkTo',x:1,z:1,reason:'return'});expect(f.actions.filter(a=>a.type==='useInventoryItem')).toHaveLength(1);await expect(p.session.sdk.sendInteractNpc(8,1)).rejects.toThrow('stopped before production');Object.assign(f.player,{worldX:2449,worldZ:3482,level:1});const r=await p.finish({ok:false,atBank:true,failure:'stopped'});expect(r.doses).toBe(1);expect(r.prayerRestored).toBe(true);});
test('real SDK reconnect rechecks stop at the final bait input boundary',async()=>{const{BotSDK}=await import('../vendor/rs-sdk/sdk/index');const f=protectedFixture(),source=f.s.sdk,sdk:any=new BotSDK({botUsername:'protectedfish',actionTimeout:20});Object.assign(sdk,{getState:source.getState,getInventory:source.getInventory,getSkill:source.getSkill,getStateAge:source.getStateAge,getEquipment:source.getEquipment,sendTogglePrayer:source.sendTogglePrayer});f.s.sdk=sdk;f.pack.push({id:3150,count:1,slot:2,name:'Raw karambwanji',optionsWithIndex:[]});const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await f.profile.prepare!(()=>false);let wires=0;sdk.connectionState='reconnecting';sdk.ws={readyState:WebSocket.OPEN,send:()=>{wires++;}};sdk.waitForConnection=async()=>{await Promise.resolve();f.stop();sdk.connectionState='connected';};try{await p.session.sdk.sendUseItemOnItem(0,2);}catch{}expect(wires).toBe(0);expect(p.stop()).toBe(true);});


test('concurrent walker inputs wait for the same confirmed potion settlement',async()=>{const f=protectedFixture(),send=f.s.direct;let release!:()=>void,started=false;const ack=new Promise<void>(r=>{release=r;});f.s.direct=async(a:any)=>{const result=await send(a);if(a.type==='useInventoryItem'){started=true;await ack;}return result;};const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await f.profile.prepare!(()=>false);Object.assign(f.player,{worldX:2908,worldZ:3096,level:0});f.prayers.prayerPoints=39;const first=p.session.direct({type:'walkTo',x:2908,z:3094,reason:'walker first'});while(!started)await Promise.resolve();const second=p.session.direct({type:'walkTo',x:2908,z:3092,reason:'walker next tick'});try{await Promise.resolve();expect(f.actions.filter(a=>a.type==='walkTo')).toHaveLength(0);}finally{release();await Promise.all([first,second]);}expect(f.actions.filter(a=>a.type==='useInventoryItem')).toHaveLength(1);expect(f.actions.filter(a=>a.type==='walkTo')).toHaveLength(2);});

test('declared two-potion fishing supply counts real container capacity and preserves bank reserve',async()=>{const f=protectedFixture();f.j.fishingProtection!.potionsPerUnit=2;f.j.returnTicks=600;const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);expect(f.profile.inputs[2434]).toBe(2);expect(f.profile.capacityOutputs?.[2434]).toBe(2);const nonstackable=()=>false;expect(fittingBankBatch(f.profile.inputs,f.profile.tools,5,28,nonstackable,f.profile.capacityOutputs)).toBe(5);expect(fittingBankBatch(f.profile.inputs,f.profile.tools,6,28,nonstackable,f.profile.capacityOutputs)).toBe(5);expect(f.profile.inputs[2434]*f.j.target+f.j.reserve!).toBe(5);expect(f.j.returnTicks).toBe(600);for(const n of [1,2,3]as const)expect(()=>validateBankJob({...f.j,fishingProtection:{...f.j.fishingProtection!,potionsPerUnit:n}})).not.toThrow();});

test('Lava composes prior hooks, carries owned key and observes single outbound/reverse gate and ladders',async()=>{for(const unknown of[false,true,'falseAck','lostAck','stopAfterGate','wrongSpot','offsetSpot']){let halted=false;const f=protectedFixture(),actions:any[]=[];f.j.recipe='lava';f.j.fishingProtection={prayer:14,potionsPerUnit:2,maximumDoses:16,antifire:true};f.s.sdk.getEquipment=()=>[{id:1540,slot:5,count:1}];f.j.site={x:2889,z:9765,level:0};f.player.worldX=2945;f.player.worldZ=3369;f.player.level=0;f.pack.push({id:1590,count:1,slot:2,name:'Dusty key',optionsWithIndex:[]});const oldState=f.s.sdk.getState;f.s.sdk.getState=()=>({...oldState(),nearbyNpcs:[{id:unknown==='wrongSpot'?1176:800,index:8,x:unknown==='offsetSpot'?2891:2889,z:9766,distance:Math.max(Math.abs(f.player.worldX-(unknown==='offsetSpot'?2891:2889)),Math.abs(f.player.worldZ-9766)),reachable:true,optionsWithIndex:[{text:'Bait',opIndex:1}]}],nearbyLocs:[{id:1759,x:2884,z:3397,optionsWithIndex:[{text:'Climb-down',opIndex:1}]},{id:1755,x:2884,z:9797,optionsWithIndex:[{text:'Climb-up',opIndex:1}]},{id:2623,x:2924,z:9803,optionsWithIndex:[{text:'Open',opIndex:1}]}]});f.s.sdk.sendInteractLoc=async(_x:number,_z:number,id:number)=>{actions.push(id);f.player.worldX=2884;f.player.worldZ=id===1759?9797:3397;return{success:true};};f.s.sdk.sendUseItemOnLoc=async(slot:number,_x:number,_z:number,id:number)=>{actions.push([id,f.pack.find(i=>i.slot===slot)?.id]);if(unknown===true)return{success:false};f.player.worldX=f.player.worldX===2924?2923:2924;f.player.worldZ=9803;if(unknown==='stopAfterGate')halted=true;if(unknown==='lostAck')throw Error('lost key ACK after landing');return{success:unknown!=='falseAck'};};let prepared=0,ran=0;f.profile.site=f.j.site;f.profile.prepare=async()=>{prepared++;};f.profile.run=async()=>{ran++;return 1;};const walker:any=async()=>({pos:()=>({x:f.player.worldX,z:f.player.worldZ,level:0}),tick:f.tick,onTick:f.s.onTick,plan:(_l:any,_f:any,to:any)=>[{x:to.x,z:to.x===2889&&to.z===9765?9767:to.z}],walk:(x:number,z:number)=>{expect(x===2889&&z===9765).toBe(false);f.player.worldX=x;f.player.worldZ=z;},locs:()=>[],interactLoc:()=>({success:true})});const lava=await lavaFishingSession(f.s,f.j,()=>halted,walker);lava.attach(f.profile);expect(f.profile.tools).toContain(1590);if(unknown===true){await expect(f.profile.prepare!(()=>false)).rejects.toThrow('transition unobserved');expect(f.profile.deferBankRecovery!()).toBe(true);expect(actions).toEqual([1759,[2623,1590]]);expect(ran).toBe(0);}else if(unknown==='stopAfterGate'){await expect(f.profile.prepare!(()=>halted)).rejects.toThrow('original');expect(actions).toEqual([1759,[2623,1590],[2623,1590],1755]);expect([f.player.worldX,f.player.worldZ]).toEqual([2884,3397]);expect(f.profile.deferBankRecovery!()).toBe(false);expect(ran).toBe(0);}else if(unknown==='wrongSpot'){await expect(f.profile.prepare!(()=>false)).rejects.toThrow('adjacent native fishing shore');expect(ran).toBe(0);expect([f.player.worldX,f.player.worldZ]).toEqual([2884,3397]);}else{await f.profile.prepare!(()=>false);expect(Math.max(Math.abs(f.player.worldX-(unknown==='offsetSpot'?2891:2889)),Math.abs(f.player.worldZ-9766))).toBeLessThanOrEqual(1);expect(await f.profile.run(1,1000,()=>false)).toBe(1);expect(actions).toEqual([1759,[2623,1590],[2623,1590],1755]);expect([f.player.worldX,f.player.worldZ]).toEqual([2884,3397]);expect(prepared).toBe(1);expect(ran).toBe(1);expect(f.profile.deferBankRecovery!()).toBe(false);}}});

test('Lava antifire declares one serialized care owner, exact family capacity and fresh bounded refresh',async()=>{const f=protectedFixture();f.j.recipe='lava';f.j.returnTicks=600;f.j.fishingProtection={prayer:14,potionsPerUnit:2,maximumDoses:16,antifire:true};const equipment=[{id:1540,slot:5,count:1}];f.s.sdk.getEquipment=()=>equipment;f.pack.push({id:2452,count:1,slot:2,name:'Antifire potion(4)',optionsWithIndex:[{text:'Drink',opIndex:1}]});const original=f.s.direct;let antifires=0,release!:()=>void,started!:()=>void;const held=new Promise<void>(r=>release=r),begun=new Promise<void>(r=>started=r);f.s.direct=async(a:any)=>{const row=f.pack.find(i=>i.slot===a.slot);if(a.type==='useInventoryItem'&&row&&[2452,2454,2456,2458].includes(row.id)){antifires++;if(antifires===2){started();await held;}const next:Record<number,number>={2452:2454,2454:2456,2456:2458,2458:229},before=row.id;row.id=next[before];f.advance(1);f.messages.push({type:0,sender:'',fromSelf:false,observationId:f.messages.length+1,tick:f.tick(),text:before===2452?'You have 3 doses of potion left.':'You have 2 doses of potion left.'});return{success:true};}return original(a);};const protectedTrip=await fishingProtectionSession(f.s,f.j,f.request);protectedTrip.attach(f.profile);expect(f.profile.inputs[2452]).toBe(1);expect(f.profile.outputs).toEqual(expect.arrayContaining([2452,2454,2456,2458,229]));expect(f.profile.capacityOutputs?.[2452]).toBe(1);await f.profile.prepare!(()=>false);expect(antifires).toBe(1);await Promise.all([protectedTrip.session.direct({type:'walkTo',x:1,z:1,reason:'test'}),protectedTrip.session.direct({type:'walkTo',x:2,z:2,reason:'test'})]);expect(antifires).toBe(1);f.advance(588);const before=f.actions.length,one=protectedTrip.session.direct({type:'walkTo',x:3,z:3,reason:'test'});await begun;const two=protectedTrip.session.direct({type:'walkTo',x:4,z:4,reason:'test'});await Promise.resolve();await Promise.resolve();expect(f.actions).toHaveLength(before);release();await Promise.all([one,two]);expect(f.actions).toHaveLength(before+2);expect(antifires).toBe(2);const r=await protectedTrip.finish({ok:true,atBank:true,failure:'-'});expect(r.potionReceipts.map(r=>r.kind)).toEqual(['antifire','antifire']);expect(r.doses).toBe(2);});
test('Lava refuses missing protection or shield and non-Lava cannot declare antifire',async()=>{const f=protectedFixture();expect(()=>validateBankJob({...f.j,recipe:'lava'})).toThrow('antifire');expect(()=>validateBankJob({...f.j,fishingProtection:{...f.j.fishingProtection!,antifire:true}})).toThrow();f.j.recipe='lava';f.j.fishingProtection!.antifire=true;await expect(fishingProtectionSession(f.s,f.j,f.request)).rejects.toThrow('shield');expect(f.actions).toHaveLength(0);});

test('unacknowledged Lava antifire conversion parks without another potion or movement',async()=>{const f=protectedFixture();f.j.recipe='lava';f.j.fishingProtection={prayer:14,potionsPerUnit:2,maximumDoses:16,antifire:true};f.s.sdk.getEquipment=()=>[{id:1540,slot:5,count:1}];f.pack.push({id:2452,count:1,slot:2,name:'Antifire potion(4)',optionsWithIndex:[{text:'Drink',opIndex:1}]});let paid=0;const direct=f.s.direct;f.s.direct=async(a:any)=>{const row=f.pack.find(i=>i.slot===a.slot);if(a.type==='useInventoryItem'&&row?.id===2452){paid++;row.id=2454;return{success:true};}return direct(a);};const p=await fishingProtectionSession(f.s,f.j,f.request);p.attach(f.profile);await expect(f.profile.prepare!(()=>false)).rejects.toThrow();expect(paid).toBe(1);expect(f.profile.deferBankRecovery!()).toBe(true);const before=f.actions.length;await expect(p.session.direct({type:'walkTo',x:1,z:1,reason:'test'})).rejects.toThrow();expect(paid).toBe(1);expect(f.actions).toHaveLength(before);});

test('Lava omitted bank admits Falador and actual active no-catch fishing returns before its known antifire deadline',async()=>{const{runStagedFishing}=await import('../packages/workers/src/gather');const f=protectedFixture();f.j.recipe='lava';f.j.bank=undefined;f.j.fishingProtection={prayer:14,potionsPerUnit:2,maximumDoses:16,antifire:true};f.player.worldX=2945;f.player.worldZ=3369;f.player.level=0;f.s.sdk.getEquipment=()=>[{id:1540,slot:5,count:1}];f.pack[0]!.id=1585;f.pack.push({id:313,count:10,slot:3,name:'Fishing bait',optionsWithIndex:[]},{id:2452,count:1,slot:2,name:'Antifire potion(4)',optionsWithIndex:[{text:'Drink',opIndex:1}]});f.s.sdk.sendWalk=async()=>({success:true});let cast=0,antifireAt=-1;const base=f.s.sdk.getState,raw=f.s.direct;f.s.sdk.getState=()=>({...base(),skills:[...base().skills,{name:'Fishing',level:99,baseLevel:99,experience:0}],nearbyNpcs:[{id:800,index:8,x:2889,z:9766,distance:1,reachable:true,optionsWithIndex:[{text:'Bait',opIndex:1}]}]});f.s.direct=async(a:any)=>{const row=f.pack.find(i=>i.slot===a.slot);if(a.type==='useInventoryItem'&&row?.id===2452){antifireAt=f.tick();row.id=2454;f.messages.push({type:0,sender:'',fromSelf:false,observationId:f.messages.length+1,tick:f.tick(),text:'You have 3 doses of potion left.'});return{success:true};}return raw(a);};const p=await fishingProtectionSession(f.s,f.j,f.request);f.profile.run=async(_n,cap,stop)=>{const d:any={state:f.s.sdk.getState,tick:f.tick,stopped:stop,interact:async()=>{cast++;return{success:true};},wait:async(predicate:()=>boolean,ticks:number)=>{for(let i=0;i<ticks;i++){if(predicate())return true;f.advance(1);}return predicate();},step:async()=>{f.advance(1);}};await runStagedFishing(d,{method:'lava',amount:1,cap,progressTicks:300,maxAttempts:10,xpRate:25});return 1;};p.attach(f.profile);await f.profile.prepare!(()=>false);f.advance(550);await expect(f.profile.run(1,500,()=>false)).rejects.toThrow('fishing tick cap');expect(cast).toBe(1);expect(f.tick()).toBeLessThan(antifireAt+600);expect(f.pack.find(i=>i.slot===2)!.id).toBe(2454);expect(f.profile.deferBankRecovery!()).toBe(false);});

test('paired Lava gates serialize the native three tick shared loc replacement and release after failure',async()=>{
 let tick=0,active=0,max=0;const listeners=new Set<()=>void>(),events:{kind:string;tick:number}[]=[],timer=setInterval(()=>{tick++;for(const f of [...listeners])f();},1),s:any={sdk:{config:{host:'gate-test',port:1},getState:()=>({})},tick:()=>tick,onTick:(f:()=>void)=>{listeners.add(f);return()=>listeners.delete(f);}};
 try{const run=(id:string)=>lavaGateTurn(s,()=>{},async()=>{active++;max=Math.max(max,active);events.push({kind:id+'start',tick});await new Promise(r=>setTimeout(r,3));active--;events.push({kind:id+'end',tick});return id;});expect(await Promise.all([run('a'),run('b')])).toEqual(['a','b']);expect(max).toBe(1);expect(events[2]!.tick-events[1]!.tick).toBeGreaterThanOrEqual(4);await expect(lavaGateTurn(s,()=>{},async()=>{throw Error('unknown crossing');})).rejects.toThrow('unknown crossing');expect(await run('c')).toBe('c');}finally{clearInterval(timer);}
});

test('runBankProfile skips idle closeModal, batches direct bank ops with -1 fill, and omits post-trip sleep for cooking',async()=>{
 let tick=0,generation=1,bankOpen=false,modalCloses=0,botOpenCalls=0,botWithdrawCalls=0,botDepositCalls=0;
 const listeners=new Set<()=>void>(),directActions:any[]=[],locClicks:any[]=[];
 const stored=new Map<number,number>([[335,56]]),pack:{id:number;name:string;count:number;slot:number}[]=[];
 const rows=()=>[...stored].filter(([,c])=>c>0).map(([id,count],slot)=>({id,count,slot,name:id===335?'Raw trout':id===333?'Trout':'item-'+id}));
 const player={name:'FastBankJob',lifeId:1,level:0,worldX:2811,worldZ:3441};
 const booth={id:2213,name:'Bank booth',x:2811,z:3442,distance:1,reachable:true,optionsWithIndex:[{text:'Use-quickly',opIndex:2}]};
 const s:any={
  name:player.name,directBurst:true,tick:()=>tick,ended:new Promise(()=>{}),
  onTick:(f:()=>void)=>{listeners.add(f);return()=>listeners.delete(f);},
  bankObservation:()=>bankOpen?{generation,at:Date.now(),items:rows()}:null,
  client:{objType:()=>({stackable:false})},
  direct:async(a:any)=>{
   directActions.push(a);
   if(a.type==='bankWithdraw'){
    const row=rows().find(r=>r.slot===a.slot);
    if(row){
     const take=a.amount===-1?Math.min(row.count,28-pack.length):Math.min(row.count,a.amount);
     stored.set(row.id,(stored.get(row.id)??0)-take);
     for(let i=0;i<take;i++)pack.push({id:row.id,name:row.name,count:1,slot:pack.length});
     generation++;
    }
   }else if(a.type==='bankDeposit'){
    const item=pack.find(i=>i.slot===a.slot);
    if(item){
     const moved=pack.filter(i=>i.id===item.id).reduce((n,i)=>n+i.count,0);
     stored.set(item.id,(stored.get(item.id)??0)+moved);
     for(let i=pack.length-1;i>=0;i--)if(pack[i]!.id===item.id)pack.splice(i,1);
     generation++;
    }
   }
   return{success:true};
  },
  sdk:{
   getInventory:()=>pack,
   getSkill:()=>({level:99,baseLevel:99}),
   getState:()=>({player,inventory:pack,bank:{isOpen:bankOpen,items:bankOpen?rows():[]},interface:{isOpen:false},dialog:{isOpen:false},modalOpen:false,nearbyLocs:[booth]}),
   sendCloseModal:async()=>{modalCloses++;return{success:true};},
   sendInteractLoc:async(x:number,z:number,id:number,op:number)=>{locClicks.push({x,z,id,op});bankOpen=true;generation++;return{success:true};},
  },
  bot:{
   openBank:async()=>{botOpenCalls++;bankOpen=true;generation++;return{success:true};},
   closeBank:async()=>{bankOpen=false;return{success:true};},
   withdrawItem:async()=>{botWithdrawCalls++;return{success:true};},
   depositItem:async()=>{botDepositCalls++;return{success:true};},
  },
 };
 const bank={x:2811,z:3441,level:0};
 const p:BankProfile={
  bank,site:bank,inputs:{335:1},tools:[],outputs:[333],
  run:async(n)=>{
   for(let i=0;i<n;i++){
    const idx=pack.findIndex(it=>it.id===335);
    pack[idx]={...pack[idx]!,id:333,name:'Trout'};
   }
   return n;
  },
 };
 const timer=setInterval(()=>{tick++;for(const f of [...listeners])f();},1);
 try{
  const t0=tick;
  const r=await runBankProfile(s,{family:'cooking',recipe:'cooking_generic_trout',target:28,batch:28,cap:200,returnTicks:20,members:true},p);
  expect(r.ok).toBe(true);
  expect(r.banked[333]).toBe(28);
  // Idle closeModal skipped; booth opened directly via Use-quickly; direct bankWithdraw used -1 Withdraw-All fill and direct bankDeposit banked Trout.
  expect(modalCloses).toBe(0);
  expect(botOpenCalls).toBe(0);
  expect(botWithdrawCalls).toBe(0);
  expect(botDepositCalls).toBe(0);
  expect(locClicks).toEqual([{x:2811,z:3442,id:2213,op:2},{x:2811,z:3442,id:2213,op:2}]);
  expect(directActions.find(a=>a.type==='bankWithdraw')?.amount).toBe(-1);
  expect(directActions.some(a=>a.type==='bankDeposit')).toBe(true);
  // No post-trip waitTicks(s, 3) burned on cooking.
  expect(tick-t0).toBeLessThan(3);
 }finally{clearInterval(timer);}
});

test('banked fishing excludes bigNet from auto-knife while enabling 3t knife reset for cage when knife and logs are carried',async()=>{
 for(const recipe of['bigNet','cage']as const){
  let tick=0,generation=1,bankOpen=false,xp=0;
  const listeners=new Set<()=>void>(),directTypes:string[]=[];
  const toolId=recipe==='bigNet'?305:301,catchId=recipe==='bigNet'?353:377,catchXp=recipe==='bigNet'?20*25:90*25;
  const spotId=recipe==='bigNet'?322:321,opIndex=1,opText=recipe==='bigNet'?'Net':'Cage';
  const itemName=(id:number)=>id===305?'Big fishing net':id===301?'Lobster pot':id===946?'Knife':id===1511?'Logs':id===353?'Raw mackerel':'Raw lobster';
  const stored=new Map<number,number>(),pack:{id:number;name:string;count:number;slot:number}[]=[
   {id:toolId,name:itemName(toolId),count:1,slot:0},
   {id:946,name:itemName(946),count:1,slot:1},
   {id:1511,name:itemName(1511),count:1,slot:2},
  ];
  const rows=()=>[...stored].filter(([,c])=>c>0).map(([id,count],slot)=>({id,count,slot,name:itemName(id)}));
  const spot={id:spotId,index:4,name:'Fishing spot',x:2840,z:3431,distance:1,reachable:true,options:[opText],optionsWithIndex:[{text:opText,opIndex}]};
  const player={name:'FishBankJob',lifeId:1,level:0,worldX:2840,worldZ:3432,animId:-1};
  const catchOne=()=>{pack.push({id:catchId,name:itemName(catchId),count:1,slot:pack.length});xp+=catchXp;};
  const s:any={
   name:player.name,tick:()=>tick,ended:new Promise(()=>{}),
   onTick:(f:()=>void)=>{listeners.add(f);return()=>listeners.delete(f);},
   bankObservation:()=>bankOpen?{generation,at:Date.now(),items:rows()}:null,
   client:{objType:()=>({stackable:false})},
   direct:async(a:any)=>{
    directTypes.push(a.type);
    if(a.type==='interactNpc')catchOne();
    return{success:true};
   },
   sdk:{
    getInventory:()=>pack,
    getSkill:(name:string)=>({level:99,baseLevel:99,experience:name==='Fishing'?xp:0}),
    getSkillXp:(name:string)=>name==='Fishing'?xp:0,
    getState:()=>({inGame:true,player,inventory:pack,skills:[{name:'Hitpoints',level:99,baseLevel:99,experience:0},{name:'Fishing',level:99,baseLevel:99,experience:xp}],nearbyNpcs:[spot],bank:{isOpen:bankOpen,items:bankOpen?rows():[]},interface:{isOpen:false},dialog:{isOpen:false,options:[],isWaiting:false},modalOpen:false,nearbyLocs:[]}),
    sendCloseModal:async()=>({success:true}),
    sendWalk:async()=>({success:true}),
    sendInteractNpc:async()=>{catchOne();return{success:true};},
    sendUseItemOnItem:async()=>({success:true}),
   },
   bot:{
    openBank:async()=>{bankOpen=true;generation++;return{success:true};},
    closeBank:async()=>{bankOpen=false;return{success:true};},
    withdrawItem:async(item:{id:number},n:number)=>{stored.set(item.id,(stored.get(item.id)??0)-n);for(let i=0;i<n;i++)pack.push({id:item.id,name:itemName(item.id),count:1,slot:pack.length});generation++;return{success:true};},
    depositItem:async(item:{id:number})=>{const n=pack.filter(i=>i.id===item.id).reduce((a,i)=>a+i.count,0);stored.set(item.id,(stored.get(item.id)??0)+n);for(let i=pack.length-1;i>=0;i--)if(pack[i]!.id===item.id)pack.splice(i,1);generation++;return{success:true};},
   },
  };
  const timer=setInterval(()=>{tick++;for(const f of [...listeners])f();},1);
  try{
   const tile={x:2840,z:3432,level:0};
   const r=await runBankJob(s,{family:'fishing',recipe,target:1,batch:1,cap:200,returnTicks:20,members:true,bank:tile,site:tile});
   expect(r.failure).toBe('-');
   expect(r.ok).toBe(true);
   expect(r.banked[catchId]).toBe(1);
   if(recipe==='bigNet'){
    expect(directTypes.includes('useItemOnItem')).toBe(false);
    expect(directTypes.includes('clickComponent')).toBe(false);
   }else{
    expect(directTypes).toContain('useItemOnItem');
    expect(directTypes).toContain('clickComponent');
   }
  }finally{clearInterval(timer);}
 }
});
