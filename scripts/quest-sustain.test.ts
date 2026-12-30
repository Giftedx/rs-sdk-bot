import {expect,test} from 'bun:test';
import {noteSessionPoison,sessionPoisoned,ANTIPOISON_IDS,selectQuestFood,startQuestSustain,questFoodDefinitions,defaultEatAt} from '../packages/core/src/sustain';
import {waitUntil} from '../packages/core/src/ticks';
import {withdrawBatchFast} from '../packages/core/src/bank-trip';

const item=(id:number,slot=0,count=1,op=1)=>({id,slot,count,optionsWithIndex:[{text:'Eat',opIndex:op}]});
const snapshot=(hp:number,max=20,inventory=[item(379)])=>({skills:[{name:'Hitpoints',level:hp,baseLevel:max}],inventory});
const policy={food:[379,2327,2323],eatAt:40};
test('pinned food forms keep half pies eligible and use our server healing values',()=>{
 const defs=questFoodDefinitions();expect(defs.get(2327)?.heal).toBe(4);expect(defs.get(2323)?.heal).toBe(5);
 expect(selectQuestFood(snapshot(14,20,[item(2331,4,1,3)]),policy)).toMatchObject({item:{id:2331,slot:4},opIndex:3});
 expect(selectQuestFood(snapshot(20),policy)).toBeNull();
 expect(selectQuestFood(snapshot(0),policy)).toBeNull();
});
test('a fitting heal wins across inventory, reserved inputs and notes remain unavailable',()=>{
 expect(selectQuestFood(snapshot(16,20,[item(379),item(2327,1)]),policy)?.item.id).toBe(2327);
 const p={food:[2325,379],eatAt:40,reserved:{2325:1}};
 expect(selectQuestFood(snapshot(8,20,[item(2325),item(379,1)]),p)?.item.id).toBe(379);
 expect(selectQuestFood(snapshot(8,20,[item(2325)]),p)).toBeNull();
 expect(selectQuestFood(snapshot(8,20,[item(2326)]),{food:[2325],eatAt:40})).toBeNull();
 expect(selectQuestFood(snapshot(8,20,[{...item(379),optionsWithIndex:[{text:'Use',opIndex:1}]}]),policy)).toBeNull();
});
test('largest takes the meal that heals most, from any slot, and the first slot without it',()=>{
 const pack=[item(1891),item(333,1),item(329,2)],p={food:[1891,333,329],eatAt:45};
 expect(selectQuestFood(snapshot(30,99,pack),p)?.item.id).toBe(1891);
 expect(selectQuestFood(snapshot(30,99,pack),{...p,largest:true})?.item.id).toBe(329);
 let fight=false;const live={...p,largest:()=>fight};
 expect(selectQuestFood(snapshot(30,99,pack),live)?.item.id).toBe(1891);
 fight=true;expect(selectQuestFood(snapshot(30,99,pack),live)?.item.id).toBe(329);
 // A meal that heals too much is no choice while a smaller one fits.
 expect(selectQuestFood(snapshot(92,99,pack),{...p,eatAt:99,largest:true})?.item.id).toBe(333);
 expect(selectQuestFood(snapshot(97,99,pack.slice(2)),{...p,eatAt:99,largest:true})?.item.id).toBe(329);
});

function game(initial= snapshot(8,20,[item(2327)])){
 let state=initial,tick=0;const callbacks=new Set<()=>void>();const sent:any[]=[];
 let reply:()=>Promise<{success:boolean;message?:string}>=async()=>({success:true});
 const s={sdk:{getState:()=>state},tick:()=>tick,onTick:(f:()=>void)=>{callbacks.add(f);return()=>callbacks.delete(f);},direct:async(a:unknown)=>{sent.push(a);return reply();}};
 return {s,sent,set:(v:typeof state)=>{state=v;},reply:(r:typeof reply)=>{reply=r;},listeners:()=>callbacks.size,step:async()=>{tick++;for(const f of callbacks)f();for(let n=0;n<5;n++)await Promise.resolve();}};
}
test('one in-flight eat is counted only after its exact partial-form effect, then resumes from that form',async()=>{
 const g=game();let eaten=0;const eater=startQuestSustain(g.s,{...policy,onConsumed:()=>eaten++});
 await g.step();await g.step();expect(g.sent.length).toBe(1);expect(eaten).toBe(0);
 g.set(snapshot(12,20,[item(2331)]));await g.step();expect(eaten).toBe(1);
 await g.step();expect(g.sent.length).toBe(2);
 g.set(snapshot(16,20,[item(2313)]));await g.step();expect(eaten).toBe(2);expect(eater.failure()).toBeNull();eater.stop();
});
test('a debit without the required partial form does not prove an eat',async()=>{
 const g=game();let eaten=0;const eater=startQuestSustain(g.s,{...policy,timeoutTicks:3,onConsumed:()=>eaten++});
 await g.step();g.set(snapshot(12,20,[]));for(let n=0;n<3;n++)await g.step();
 expect(eaten).toBe(0);expect(eater.failure()).toContain('transform');expect(g.listeners()).toBe(0);
});
test('a refused dispatch and a no-effect deadline surface failure rather than useful-eat counts',async()=>{
 const g=game();g.reply(async()=>({success:false,message:'refused'}));const refused=startQuestSustain(g.s,policy);
 for(let n=0;n<2;n++)await g.step();expect(refused.failure()).toBeNull();await g.step();expect(refused.failure()).toContain('refused');expect(g.listeners()).toBe(0);
 const stalled=game();const e=startQuestSustain(stalled.s,{...policy,timeoutTicks:3});for(let n=0;n<5;n++)await stalled.step();
 expect(e.failure()).toContain('unobserved');expect(stalled.sent.length).toBe(1);expect(stalled.listeners()).toBe(0);
 // With dropRetries an eat with no effect is sent again that many times, then the eater fails.
 const again=game();const r=startQuestSustain(again.s,{...policy,timeoutTicks:3,dropRetries:2});for(let n=0;n<16;n++)await again.step();
 expect(r.failure()).toContain('unobserved');expect(again.sent.length).toBe(3);
});
test('a click that the client holds after a landing starts its food delay and its deadline when it is sent',async()=>{
 const g=game(snapshot(8,20,[item(379),item(379,1)]));let send=()=>{};
 g.reply(()=>new Promise(done=>{send=()=>done({success:true});}));
 const e=startQuestSustain(g.s,{...policy,timeoutTicks:3});await g.step();expect(g.sent.length).toBe(1);
 // The hold lasts longer than the deadline (landing-hold.ts). The guard waits for the answer.
 for(let n=0;n<8;n++)await g.step();
 expect(e.failure()).toBeNull();expect(g.sent.length).toBe(1);
 // The server takes the next bite 3 ticks after this one, so a bite after 2 ticks would be lost.
 send();for(let n=0;n<5;n++)await Promise.resolve();
 g.set(snapshot(8,20,[item(379,1)]));await g.step();await g.step();expect(g.sent.length).toBe(1);
 await g.step();expect(g.sent.length).toBe(2);expect(e.failure()).toBeNull();e.stop();
});
test('a click with no answer fails after the longest hold, also at the end of a quest',async()=>{
 const g=game();g.reply(()=>new Promise(()=>{}));const e=startQuestSustain(g.s,policy);await g.step();
 for(let n=0;n<29;n++)await g.step();expect(e.failure()).toBeNull();
 await g.step();expect(e.failure()).toContain('unobserved');expect(g.listeners()).toBe(0);
 const last=game();let send=()=>{};last.reply(()=>new Promise(done=>{send=()=>done({success:true});}));
 const quest=startQuestSustain(last.s,policy);await last.step();let done=false;const end=quest.settle().then(()=>{done=true;});
 for(let n=0;n<10;n++)await last.step();expect(done).toBe(false);
 send();for(let n=0;n<5;n++)await Promise.resolve();last.set(snapshot(12,20,[item(2331)]));await last.step();await end;
 expect(quest.failure()).toBeNull();expect(last.sent.length).toBe(1);
});
test('no second eat starts at full HP, after stop or when the latest slot is no longer eligible',async()=>{
 const g=game(snapshot(20));const e=startQuestSustain(g.s,policy);await g.step();expect(g.sent.length).toBe(0);
 g.set(snapshot(8,20,[]));await g.step();expect(g.sent.length).toBe(0);e.stop();g.set(snapshot(8));await g.step();expect(g.sent.length).toBe(0);
});
test('quest exit drains the already-sent bite before counting it and starts no further eat',async()=>{
 const g=game();let eaten=0;const e=startQuestSustain(g.s,{...policy,onConsumed:()=>eaten++});await g.step();
 let done=false;const end=e.settle().then(()=>{done=true;});expect(done).toBe(false);
 g.set(snapshot(12,20,[item(2331)]));await g.step();await end;expect(eaten).toBe(1);expect(done).toBe(true);
 for(let n=0;n<4;n++)await g.step();expect(g.sent.length).toBe(1);expect(g.listeners()).toBe(0);
});
test('a held click on a slot that another eater emptied is sent again on the next tick with the slot of the next meal',async()=>{
 const g=game(snapshot(8,20,[item(379),item(379,1)]));let refuse=()=>{};
 g.reply(()=>new Promise(done=>{refuse=()=>done({success:false,message:'Failed to use inventory item'});}));
 const e=startQuestSustain(g.s,policy);await g.step();expect(g.sent.at(-1)).toMatchObject({slot:0});
 g.set(snapshot(12,20,[item(379,1)]));for(let n=0;n<4;n++)await g.step();
 g.reply(async()=>({success:true}));refuse();for(let n=0;n<5;n++)await Promise.resolve();
 expect(e.failure()).toBeNull();
 await g.step();expect(g.sent.length).toBe(2);expect(g.sent.at(-1)).toMatchObject({slot:1});
 g.set(snapshot(20,20,[]));await g.step();expect(e.failure()).toBeNull();e.stop();
});
test('a meal that stays refused ends the eater only at low hitpoints',async()=>{
 const g=game(snapshot(35,99,[item(379)]));g.reply(async()=>({success:false,message:'refused'}));const e=startQuestSustain(g.s,policy);
 for(let n=0;n<12;n++)await g.step();expect(e.failure()).toBeNull();expect(g.sent.length).toBe(6);
 g.set(snapshot(20,99,[item(379)]));for(let n=0;n<3;n++)await g.step();expect(e.failure()).toContain('refused');
});
test('a meal that stays refused releases a current quest wait instead of waiting120ticks',async()=>{
 const g=game();g.reply(async()=>({success:false,message:'refused'}));const e=startQuestSustain(g.s,policy);
 const pending=waitUntil(g.s,()=>false,{timeoutTicks:120,signal:e.aborted});for(let n=0;n<3;n++)await g.step();
 expect(await pending).toBe(false);expect(e.failure()).toContain('refused');expect(g.listeners()).toBe(0);
});
test('mutable inventory publication cannot rewrite the pending bite identity',async()=>{
 const original=item(2327);const g=game(snapshot(8,20,[original]));let eaten=0;
 const e=startQuestSustain(g.s,{...policy,onConsumed:()=>eaten++});await g.step();original.id=2331;await g.step();
 expect(eaten).toBe(1);expect(e.failure()).toBeNull();e.stop();
});
test('a new life cannot spend food before the quest death watcher runs',async()=>{
 const g=game({...snapshot(8),player:{lifeId:1,respawnCount:0}} as any);const e=startQuestSustain(g.s,policy);
 g.set({...snapshot(8),player:{lifeId:2,respawnCount:1}} as any);await g.step();
 expect(g.sent.length).toBe(0);expect(e.failure()).toContain('life changed');expect(e.aborted.aborted).toBe(true);
});

test('the default eat level follows the maximum, so a low account fights on through small hits',()=>{
 expect([17,40,66,67,99].map(defaultEatAt)).toEqual([10,24,39,40,40]);
 const state=(level:number)=>({skills:[{name:'Hitpoints',level,baseLevel:40}],inventory:[{id:379,slot:0,optionsWithIndex:[{text:'Eat',opIndex:1}]}]});
 expect(selectQuestFood(state(39),{food:[379],eatAt:defaultEatAt})).toBeNull();
 expect(selectQuestFood(state(25),{food:[379],eatAt:defaultEatAt})).toBeNull();
 expect(selectQuestFood(state(24),{food:[379],eatAt:defaultEatAt})?.item.id).toBe(379);
 expect(selectQuestFood(state(39),{food:[379],eatAt:40})?.item.id).toBe(379);
});

test('startQuestSustain holds non-danger eats while bank or shop is open, then eats when closed or in danger',async()=>{
 const calmBank=game({...snapshot(33,99,[item(329,0)]),bank:{isOpen:true}} as any);
 const eCalm=startQuestSustain(calmBank.s,{food:[329],eatAt:60});
 await calmBank.step();
 await calmBank.step();
 expect(calmBank.sent.length).toBe(0);
 calmBank.set({...snapshot(33,99,[item(329,0)]),shop:{isOpen:true}} as any);
 await calmBank.step();
 expect(calmBank.sent.length).toBe(0);
 calmBank.set({...snapshot(33,99,[item(329,0)]),bank:{isOpen:false}} as any);
 await calmBank.step();
 expect(calmBank.sent.length).toBe(1);
 eCalm.stop();

 const combatBank=game({...snapshot(33,99,[item(329,0)]),bank:{isOpen:true},player:{combat:{inCombat:true}}} as any);
 const eCombat=startQuestSustain(combatBank.s,{food:[329],eatAt:60});
 await combatBank.step();
 expect(combatBank.sent.length).toBe(1);
 eCombat.stop();

 const damagedBank=game({...snapshot(45,99,[item(329,0)]),bank:{isOpen:true}} as any);
 const eDamaged=startQuestSustain(damagedBank.s,{food:[329],eatAt:60});
 await damagedBank.step();
 expect(damagedBank.sent.length).toBe(0);
 damagedBank.set({...snapshot(40,99,[item(329,0)]),bank:{isOpen:true}} as any);
 await damagedBank.step();
 expect(damagedBank.sent.length).toBe(1);
 eDamaged.stop();
});

test('a lingering combat flag preserves the Zanaris knife, salmon and Withdraw-X coin batch until bank close',async()=>{
 for(const [hp,age] of [[47,11],[48,16]] as const){
  const stock=(knife:number,salmon:number,coins:number)=>[
   {id:946,slot:21,count:knife},{id:329,slot:79,count:salmon},{id:995,slot:0,count:coins},
  ];
  const combat={inCombat:true,targetIndex:-1,targetType:'none',lastDamageTick:1};
  const state=(inventory:ReturnType<typeof item>[],items:ReturnType<typeof stock>)=>({
   ...snapshot(hp,99,inventory),bank:{isOpen:items.length>0,items},player:{combat},
  });
  const g=game(state([],stock(2,190,10559)));
  const eater=startQuestSustain(g.s,{food:[329],eatAt:59});
  for(let i=0;i<age;i++)await g.step();
  const pack=[item(946,0),...Array.from({length:10},(_,i)=>item(329,i+1))];
  let batch=0;
  const result=await withdrawBatchFast(g.s,[{id:946,amount:1},{id:329,amount:10},{id:995,amount:60}],async settled=>{
   const coins=batch++>0;
   g.set(coins?state([...pack,item(995,11,60)],stock(1,180,10499)):state(pack,stock(1,180,10559)));
   await g.step();
   return settled();
  });
  expect(result).toMatchObject({ok:true,ticks:2,withdrawn:{946:1,329:10,995:60}});
  expect(g.sent.map(a=>[a.type,a.amount])).toEqual([['bankWithdraw',1],['bankWithdraw',10],['bankWithdraw',60]]);
  g.set(state([...pack,item(995,11,60)],[]));
  await g.step();
  expect(g.sent[3]).toMatchObject({type:'useInventoryItem',slot:1});
  eater.stop();
 }
});

test('an active target, recent hit, unknown damage age or urgent HP still interrupts the bank',async()=>{
 for(const [hp,lastDamageTick,targetIndex] of [[47,2,-1],[47,-1,-1],[47,1,42],[22,1,-1]] as const){
  const g=game(snapshot(hp,99,[]));
  const eater=startQuestSustain(g.s,{food:[329],eatAt:59});
  for(let i=0;i<11;i++)await g.step();
  g.set({...snapshot(hp,99,[item(329)]),bank:{isOpen:true},player:{combat:{inCombat:true,targetIndex,targetType:targetIndex===-1?'none':'npc',lastDamageTick}}} as any);
  await g.step();
  expect(g.sent).toHaveLength(1);
  eater.stop();
 }
});

test('startQuestSustain drinks lowest-dose unreserved antipoison when poisoned unless blocked by calm service window',async()=>{
 const antiItem=(id:number,slot:number)=>({id,slot,count:1,optionsWithIndex:[{text:'Drink',opIndex:1}]});
 const base=(inv:any[],gameMessages:any[],extra:any={})=>({
  skills:[{name:'Hitpoints',level:80,baseLevel:99}],
  inventory:inv,
  gameMessages,
  ...extra,
 });
 const g=game(base([item(385,0),antiItem(2446,1),antiItem(179,2)],[{text:'You have been poisoned!'}]) as any);
 const e=startQuestSustain(g.s,{food:[385],eatAt:40,reserved:{179:1}});
 // Pre-existing poison message before start does not fire on tick 1 without a fresh message.
 await g.step();
 expect(g.sent).toHaveLength(0);

 // New poison message drinks unreserved 2446 while skipping reserved 179.
 g.set(base([item(385,0),antiItem(2446,1),antiItem(179,2)],[{text:'You have been poisoned!'},{text:'You have been poisoned!'}],{bank:{isOpen:true}}) as any);
 await g.step();
 expect(g.sent).toHaveLength(0);

 g.set(base([item(385,0),antiItem(2446,1),antiItem(179,2)],[{text:'You have been poisoned!'},{text:'You have been poisoned!'}]) as any);
 await g.step();
 expect(g.sent).toEqual([{type:'useInventoryItem',slot:1,optionIndex:1,reason:'SDK antipoison'}]);
 expect(ANTIPOISON_IDS[0]).toBe(179);
 e.stop();
});

test('a poison from one quest is still known to the next sustain of the session, until a dose cures it', async () => {
 const antiItem=(id:number,slot:number)=>({id,slot,count:1,optionsWithIndex:[{text:'Drink',opIndex:1}]});
 const base=(inv:any[],texts:string[])=>({skills:[{name:'Hitpoints',level:80,baseLevel:99}],inventory:inv,gameMessages:texts.map(text=>({text}))});
 const g=game(base([],[]) as any);
 const first=startQuestSustain(g.s,{food:[385],eatAt:40});
 g.set(base([],['You have been poisoned!']) as any);
 await g.step();
 first.stop();
 expect(sessionPoisoned(g.s.sdk,g.s.tick())).toBe(true);
 // The next sustain starts behind the message, and the account now holds a dose.
 g.set(base([antiItem(175,0)],['You have been poisoned!']) as any);
 const next=startQuestSustain(g.s,{food:[385],eatAt:40});
 await g.step();
 expect(g.sent).toEqual([{type:'useInventoryItem',slot:0,optionIndex:1,reason:'SDK antipoison'}]);
 g.set(base([],['You have been poisoned!']) as any);
 await g.step();
 expect(sessionPoisoned(g.s.sdk,g.s.tick())).toBe(false);
 next.stop();
});

test('a withdrawal of the same food hides no failure: the click is lost, and the eater goes on', async () => {
 const at=(count:number,hp:number)=>snapshot(hp,20,[item(379,0,count)]);
 const g=game(at(2,8));
 const e=startQuestSustain(g.s,{food:[379],eatAt:15,dropRetries:2});
 await g.step();
 expect(g.sent).toHaveLength(1);
 // The bank interface takes no eat click, and the same ticks bring four more of the food.
 g.set(at(6,8));
 for(let i=0;i<8;i++)await g.step();
 expect(e.failure()).toBeNull();
 expect(g.sent.length).toBeGreaterThan(1);
 e.stop();
});

test('a poison hit with no message makes the running eater drink a dose', async () => {
 const g=game({skills:[{name:'Hitpoints',level:80,baseLevel:99}],inventory:[{id:175,slot:0,count:1,optionsWithIndex:[{text:'Drink',opIndex:1}]}],gameMessages:[]} as any);
 const e=startQuestSustain(g.s,{food:[385],eatAt:40});
 await g.step();
 expect(g.sent).toEqual([]);
 noteSessionPoison(g.s.sdk,g.s.tick());
 await g.step();
 expect(g.sent).toEqual([{type:'useInventoryItem',slot:0,optionIndex:1,reason:'SDK antipoison'}]);
 e.stop();
});

test('no dose is lost on an open bank after a poison hit, and it goes in when the bank closes', async () => {
 const at=(hp:number,open:boolean)=>({skills:[{name:'Hitpoints',level:hp,baseLevel:99}],inventory:[{id:175,slot:0,count:1,optionsWithIndex:[{text:'Drink',opIndex:1}]}],gameMessages:[],bank:{isOpen:open}}) as any;
 const g=game(at(80,true));
 const e=startQuestSustain(g.s,{food:[385],eatAt:40});
 noteSessionPoison(g.s.sdk,g.s.tick());
 await g.step();
 g.set(at(74,true));
 await g.step();
 expect(g.sent).toEqual([]);
 g.set(at(74,false));
 await g.step();
 expect(g.sent).toEqual([{type:'useInventoryItem',slot:0,optionIndex:1,reason:'SDK antipoison'}]);
 e.stop();
});
