import {test,expect} from 'bun:test';
import {BANK_BATCH_MAX,decomposeBankPresets,depositBatchFast,pickNearestDirectBankerNpc,planBankTripSchedule,withdrawBatchFast} from '../src/bank-trip';

test('a direct Bank action works at Fadli without selecting Buy or a distant bank',()=>{
 const npc={id:958,index:72,name:'Fadli',x:3381,z:3268,distance:1,optionsWithIndex:[{text:'Buy',opIndex:4},{text:'Bank',opIndex:3}]};
 expect(pickNearestDirectBankerNpc([npc])).toMatchObject({npc:{index:72},op:{opIndex:3}});
 expect(pickNearestDirectBankerNpc([{...npc,optionsWithIndex:[{text:'Buy',opIndex:4}]}])).toBeUndefined();
 expect(pickNearestDirectBankerNpc([{...npc,distance:2}])).toBeUndefined();
 expect(pickNearestDirectBankerNpc([{...npc,reachable:false}])).toBeUndefined();
 expect(pickNearestDirectBankerNpc([npc],{x:3200,z:3200})).toBeUndefined();
 expect(pickNearestDirectBankerNpc([npc],null,null,{nameRe:/banker/i})).toBeUndefined();
});

test('the fairy and Shilo tellers are named Banker but must stand next to the player',()=>{
 for(const id of [498,499]){
  const teller={id,index:7,name:'Banker',x:1,z:1,distance:2,optionsWithIndex:[{text:'Bank',opIndex:3}]};
  expect(pickNearestDirectBankerNpc([teller])).toBeUndefined();
  expect(pickNearestDirectBankerNpc([{...teller,distance:1}])?.op.opIndex).toBe(3);
 }
});
import {certId} from '../src/content-facts';

test('bank schedule reserves a retained tool separately from consumed copies of the same item',()=>{
 const schedule=planBankTripSchedule({target:2,inputs:{436:1},tools:[436,436],bankStock:{436:3},reserve:1});
 expect(schedule.requiredInputs).toEqual({436:4});
 expect(schedule.shortfalls).toEqual({436:1});
 expect(schedule.feasibleUnits).toBe(1);
 expect(schedule.ready).toBe(false);
 expect(planBankTripSchedule({target:2,inputs:{436:1},tools:[436,436],bankStock:{436:4},reserve:1}).ready).toBe(true);
});

test('a missing retained tool prevents any feasible bank production even with sufficient inputs',()=>{
 const schedule=planBankTripSchedule({target:2,inputs:{436:1},tools:[2347,2347],bankStock:{436:10}});
 expect(schedule.missingTools).toEqual([2347]);
 expect(schedule.feasibleUnits).toBe(0);
 expect(schedule.feasibleTrips).toBe(0);
});

test('withdrawBatchFast matches cert ID inventory delta when asNote is true',async()=>{
 const bankItem=385; // shark
 const noted=certId(bankItem);
 expect(noted).not.toBe(bankItem);
 let tick=1;
 let inv:{id:number;count:number}[]=[];
 let bank:{slot:number;id:number;count:number}[]=[{slot:0,id:bankItem,count:10}];
 const actions:unknown[]=[];
 const s={
  tick:()=>tick,
  sdk:{getState:()=>({bank:{isOpen:true,noteMode:true,items:bank},inventory:inv})},
  direct:async(a:any)=>{
   actions.push(a);
   tick++;
   inv=[{id:noted,count:5}];
   bank=[{slot:0,id:bankItem,count:5}];
  },
  onTick:()=>()=>{},
 };
 const res=await withdrawBatchFast(s,[{id:bankItem,amount:5}],async pred=>pred(),{asNote:true});
 expect(res).toMatchObject({ok:true,withdrawn:{[bankItem]:5}});
 expect(actions.length).toBe(1);
});

function makeBankHarness(opts:{
 bank:{slot:number;id:number;count:number}[];
 inv?:{slot:number;id:number;count:number}[];
 noteMode?:boolean;
 stackable?:ReadonlySet<number>;
}){
 let tick=0;
 let noteMode=opts.noteMode??false;
 const bank=opts.bank.map(b=>({...b}));
 const inv:(({slot:number;id:number;count:number})|null)[]=Array(28).fill(null);
 for(const it of opts.inv??[])inv[it.slot]={...it};
 const stackable=opts.stackable??new Set<number>();
 const inbox:any[]=[];
 const dispatched:{tick:number;action:any}[]=[];
 const listeners=new Set<()=>void>();
 const activeInv=()=>inv.filter((x):x is {slot:number;id:number;count:number}=>x!==null&&x.count>0);
 const putInv=(id:number,count:number)=>{
  const effId=noteMode&&certId(id)!==id?certId(id):id;
  if(stackable.has(effId)||effId!==id){
   const ex=inv.find(r=>r?.id===effId);
   if(ex){ex.count+=count;return;}
   const free=inv.findIndex(r=>r===null);
   if(free>=0)inv[free]={slot:free,id:effId,count};
   return;
  }
  for(let k=0;k<count;k++){
   const free=inv.findIndex(r=>r===null);
   if(free===-1)break;
   inv[free]={slot:free,id:effId,count:1};
  }
 };
 const s={
  tick:()=>tick,
  sdk:{getState:()=>({bank:{isOpen:true,noteMode,items:bank.map(b=>({...b}))},inventory:activeInv()})},
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>{listeners.delete(cb);};},
  direct:async(a:any)=>{inbox.push(a);return{success:true};},
 };
 const flushTick=()=>{
  tick++;
  for(const a of inbox.splice(0,BANK_BATCH_MAX)){
   dispatched.push({tick,action:a});
   if(a.type==='clickComponent'){
    if(a.componentId===5386)noteMode=true;
    else if(a.componentId===5387)noteMode=false;
   }else if(a.type==='bankWithdraw'){
    const row=bank.find(b=>b.slot===a.slot);
    if(row&&row.count>0){
     const free=inv.filter(r=>r===null).length;
     const isStack=stackable.has(row.id)||(noteMode&&certId(row.id)!==row.id);
     let want=a.amount===-1?(isStack?row.count:free):a.amount;
     want=Math.min(want,row.count);
     if(!isStack)want=Math.min(want,free);
     if(want>0){row.count-=want;putInv(row.id,want);}
    }
   }else if(a.type==='bankDeposit'){
    // Mirrors InvButtonHandler.ts:44 (must exist at targeted slot) and Inventory.ts:152-177 (deletes lowest slot upward).
    const targeted=inv[a.slot];
    if(!targeted||targeted.count<=0)continue;
    const id=targeted.id;
    let rem=a.amount===-1?Number.MAX_SAFE_INTEGER:a.amount;
    let moved=0;
    for(let slot=0;slot<inv.length&&rem>0;slot++){
     const cur=inv[slot];
     if(!cur||cur.id!==id)continue;
     const take=Math.min(rem,cur.count);
     cur.count-=take;rem-=take;moved+=take;
     if(cur.count<=0)inv[slot]=null;
    }
    if(moved>0){
     const row=bank.find(b=>b.id===id);
     if(row)row.count+=moved;
     else bank.push({slot:bank.length,id,count:moved});
    }
   }
  }
  for(const cb of [...listeners])cb();
 };
 const waitUntilFn=(pred:()=>boolean,limit:number)=>new Promise<boolean>(resolve=>{
  if(pred())return resolve(true);
  let seen=0;
  const off=s.onTick(()=>{
   seen++;
   if(pred()){off();resolve(true);}
   else if(seen>=limit){off();resolve(false);}
  });
 });
 const drive=async<T>(p:Promise<T>,maxTicks=10):Promise<T>=>{
  let done=false;
  const w=p.finally(()=>{done=true;});
  for(let k=0;k<maxTicks&&!done;k++){
   for(let m=0;m<4;m++)await Promise.resolve();
   if(!done)flushTick();
  }
  return w;
 };
 return {s,bank,activeInv,dispatched,getNoteMode:()=>noteMode,waitUntilFn,drive};
}

test('decomposeBankPresets greedily splits into [10,5,1] within cap and rejects >cap',()=>{
 expect(decomposeBankPresets(-1)).toEqual([-1]);
 expect(decomposeBankPresets(3)).toEqual([1,1,1]);
 expect(decomposeBankPresets(14)).toEqual([10,1,1,1,1]);
 expect(decomposeBankPresets(18)).toEqual([10,5,1,1,1]);
 expect(decomposeBankPresets(27)).toEqual([10,10,5,1,1]);
 expect(decomposeBankPresets(19)).toBeNull();
 expect(decomposeBankPresets(24)).toBeNull();
 expect(decomposeBankPresets(14,4)).toBeNull();
});

test('withdrawBatchFast batches duplicate same-ID presets in 1 tick, sums expected deltas, and stops after -1',async()=>{
 const h=makeBankHarness({bank:[{slot:0,id:385,count:8}]});
 const res=await h.drive(withdrawBatchFast(h.s,[{id:385,amount:5},{id:385,amount:5}],h.waitUntilFn));
 expect(res).toEqual({ok:true,withdrawn:{385:8},ticks:1});
 expect(h.dispatched.map(d=>d.action.amount)).toEqual([5,5]);
 expect(new Set(h.dispatched.map(d=>d.tick)).size).toBe(1);

 const h2=makeBankHarness({bank:[{slot:0,id:385,count:10},{slot:1,id:379,count:10}]});
 const res2=await h2.drive(withdrawBatchFast(h2.s,[{id:385,amount:-1},{id:385,amount:1}],h2.waitUntilFn));
 // First batch empties slot 0 with -1; second batch observes depleted bank slot and returns missing: 385.
 expect(res2.ok).toBe(false);
 expect(res2.missing).toBe(385);
 expect(res2.withdrawn[385]).toBe(10);
 expect(h2.dispatched.map(d=>d.action.amount)).toEqual([-1]);
});

test('withdrawBatchFast decomposes <=5-packet amounts, uses -1 when >=bankCount, and falls back to Withdraw-X >5',async()=>{
 // 14 out of 100 -> [10,1,1,1,1] in 1 tick with no double-counting.
 const h1=makeBankHarness({bank:[{slot:0,id:99,count:100}]});
 const r1=await h1.drive(withdrawBatchFast(h1.s,[{id:99,amount:14}],h1.waitUntilFn));
 expect(r1).toEqual({ok:true,withdrawn:{99:14},ticks:1});
 expect(h1.dispatched.map(d=>d.action.amount)).toEqual([10,1,1,1,1]);

 // 14 out of 14 -> single -1 packet in 1 tick.
 const h2=makeBankHarness({bank:[{slot:0,id:99,count:14}]});
 const r2=await h2.drive(withdrawBatchFast(h2.s,[{id:99,amount:14}],h2.waitUntilFn));
 expect(r2).toEqual({ok:true,withdrawn:{99:14},ticks:1});
 expect(h2.dispatched.map(d=>d.action.amount)).toEqual([-1]);

 // 19 out of 100 -> >5 packets, falls back to Withdraw-X (amount: 19).
 const h3=makeBankHarness({bank:[{slot:0,id:99,count:100}]});
 const r3=await h3.drive(withdrawBatchFast(h3.s,[{id:99,amount:19}],h3.waitUntilFn));
 expect(r3).toEqual({ok:true,withdrawn:{99:19},ticks:1});
 expect(h3.dispatched.map(d=>d.action.amount)).toEqual([19]);
});

test('withdrawBatchFast merges noteMode toggle into batch #1 ahead of up to 4 withdraw packets',async()=>{
 // Toggle noteMode true->false + 4 instant packets all in 1 tick!
 const h1=makeBankHarness({
  noteMode:true,
  bank:[{slot:0,id:385,count:50},{slot:1,id:379,count:50},{slot:2,id:556,count:50},{slot:3,id:554,count:50}],
 });
 const r1=await h1.drive(withdrawBatchFast(h1.s,[
  {id:385,amount:1},{id:379,amount:5},{id:556,amount:10},{id:554,amount:1},
 ],h1.waitUntilFn,{asNote:false}));
 expect(r1).toEqual({ok:true,withdrawn:{385:1,379:5,556:10,554:1},ticks:1});
 expect(h1.getNoteMode()).toBe(false);
 expect(h1.dispatched.map(d=>d.action.type)).toEqual(['clickComponent','bankWithdraw','bankWithdraw','bankWithdraw','bankWithdraw']);
 expect(h1.dispatched[0]!.action.componentId).toBe(5387);
 expect(new Set(h1.dispatched.map(d=>d.tick)).size).toBe(1);

 // Toggle noteMode false->true + 14 -> batch #1 [5386, 10, 1, 1, 1], batch #2 [1] (2 ticks, zero Withdraw-X).
 const h2=makeBankHarness({noteMode:false,bank:[{slot:0,id:385,count:100}]});
 const r2=await h2.drive(withdrawBatchFast(h2.s,[{id:385,amount:14}],h2.waitUntilFn,{asNote:true}));
 expect(r2).toEqual({ok:true,withdrawn:{385:14},ticks:2});
 expect(h2.getNoteMode()).toBe(true);
 expect(h2.dispatched[0]!.action).toMatchObject({type:'clickComponent',componentId:5386});
 expect(h2.dispatched.slice(1).map(d=>d.action.amount)).toEqual([10,1,1,1,1]);
});

test('depositBatchFast targets highest occupied slot for partial [10,5,1] deposits and uses -1 when >=owned',async()=>{
 // 10 unstackable sharks in slots 0..9; deposit 7 -> [5,1,1] all targeting slot 9 (survives Inventory.remove deleting 0..6!).
 const inv10=Array.from({length:10},(_,slot)=>({slot,id:385,count:1}));
 const h1=makeBankHarness({bank:[],inv:inv10});
 const r1=await h1.drive(depositBatchFast(h1.s,[{id:385,amount:7}],h1.waitUntilFn));
 expect(r1).toEqual({ok:true,deposited:{385:7},ticks:1});
 expect(h1.activeInv().map(i=>i.slot)).toEqual([7,8,9]);
 expect(h1.dispatched.map(d=>({slot:d.action.slot,amount:d.action.amount}))).toEqual([
  {slot:9,amount:5},{slot:9,amount:1},{slot:9,amount:1},
 ]);

 // amount >= totalOwned -> single -1 packet.
 const inv4=Array.from({length:4},(_,slot)=>({slot,id:385,count:1}));
 const h2=makeBankHarness({bank:[],inv:inv4});
 const r2=await h2.drive(depositBatchFast(h2.s,[{id:385,amount:4}],h2.waitUntilFn));
 expect(r2).toEqual({ok:true,deposited:{385:4},ticks:1});
 expect(h2.activeInv().length).toBe(0);
 expect(h2.dispatched.map(d=>({slot:d.action.slot,amount:d.action.amount}))).toEqual([{slot:3,amount:-1}]);
});

test('leaving the bank for a walk sends one close and waits no tick', async () => {
 const {leaveBank}=await import('../src/bank-trip');
 // Route chain 50226565062 seed 7: 153 closes at tick t whose walk went out at t+1 (bot.closeBank waits for the state).
 let tick=0;const sent:any[]=[];
 const state:any={bank:{isOpen:true},interface:{isOpen:true}};
 const s={sdk:{getState:()=>state},direct:async(a:any)=>{sent.push(a);return {success:true};},onTick:(cb:()=>void)=>{queueMicrotask(()=>{tick++;cb();});return ()=>{};},tick:()=>tick};
 await leaveBank(s);
 expect(sent).toEqual([{type:'closeModal',reason:'leave bank'}]);
 expect(tick).toBe(0);
 // A closed bank sends nothing.
 state.bank.isOpen=false;state.interface.isOpen=false;
 await leaveBank(s);
 expect(sent).toHaveLength(1);
 // With no direct channel it falls back to bot.closeBank.
 const closes:string[]=[];
 await leaveBank({sdk:{getState:()=>({bank:{isOpen:true}})},bot:{closeBank:async()=>{closes.push('close');}}});
 expect(closes).toEqual(['close']);
});

test('walking from the bank sends the walk in the close tick and waits only when the walk sends no step', async () => {
 const {walkFromBank}=await import('../src/bank-trip');
 // The server closes the bank at once for a walk (MoveClickHandler) but only at the end of the tick for a close
 // (CloseModalHandler requestModalClose): a walk with no step leaves the bank open for the next command of that tick.
 let tick=0;const sent:string[]=[];
 const state:any={bank:{isOpen:true},interface:{isOpen:true}};
 const cbs=new Set<()=>void>();
 const s={sdk:{getState:()=>state},direct:async(a:any)=>{sent.push(`${tick}:${a.type}`);return {success:true};},
  onTick:(cb:()=>void)=>{cbs.add(cb);return ()=>cbs.delete(cb);},tick:()=>tick};
 const step=()=>{tick++;if(sent.some(x=>x.startsWith(`${tick-1}:`))){state.bank.isOpen=false;state.interface.isOpen=false;}for(const cb of [...cbs])cb();};
 // A walk of two ticks: the walk goes out in the close tick, and no wait follows it.
 const walked=walkFromBank(s,async()=>{sent.push(`${tick}:walkTo`);await new Promise<void>(r=>{const off=s.onTick(()=>{if(tick>=2){off();r();}});});return 'there';});
 for(let i=0;i<2;i++){await Promise.resolve();await new Promise(r=>setTimeout(r,0));step();}
 expect(await walked).toBe('there');
 expect(sent).toEqual(['0:closeModal','0:walkTo']);
 expect(tick).toBe(2);
 // A walk with no step: the bank still reads open, so it waits one tick for the closed state.
 state.bank.isOpen=true;state.interface.isOpen=true;sent.length=0;
 let done=false;
 const still=walkFromBank(s,async()=>'here').then(v=>{done=true;return v;});
 await new Promise(r=>setTimeout(r,0));
 expect(done).toBe(false);
 step();
 expect(await still).toBe('here');
 expect(sent).toEqual(['2:closeModal']);
 expect(tick).toBe(3);
});

test('ensureBankOpen dismisses queued continue dialogs after tryOpenBankerNpc and skips openBank once the queued banker opens the bank', async () => {
 const {ensureBankOpen}=await import('../src/bank-trip');
 // Run 50663502335 / 50665055672 s7/s8 at Ardougne South Bank (2655,3283): queued Fletching level-up dialogs
 // popped right after tryOpenBankerNpc sent APNPC3, then cleared during bot.openBank() so the banker opened the bank
 // right before openBank sent a redundant OPLOC2 booth click in the same tick as bankWithdraw.
 let tick=0,bankOpen=false,queuedDialogs=7,queuedBanker=false,openBankCalls=0;
 const directCalls:any[]=[];
 const listeners=new Set<()=>void>();
 const s={
  tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return ()=>listeners.delete(cb);},
  sdk:{
   getState:()=>({
    tick,
    player:{worldX:2655,worldZ:3283,level:0},
    bank:{isOpen:bankOpen,items:[]},
    dialog:{
     isOpen:queuedDialogs>0,
     pageId:queuedDialogs>0?`lvl:${queuedDialogs}`:undefined,
     options:queuedDialogs>0?[{index:1,text:'Click here to continue'}]:[],
    },
    nearbyNpcs:[{index:3572,name:'Banker',x:2657,z:3283,tileX:2657,tileZ:3283,distance:2,optionsWithIndex:[{text:'Talk-to',opIndex:1},{text:'Bank',opIndex:3}]}],
   }),
  },
  direct:async(a:any)=>{
   directCalls.push({tick,...a});
   if(a.type==='interactNpc'&&a.npcIndex===3572){
    queuedBanker=true;
    // OpNpcHandler closes the current dialog, then processQueue pops the next queued level-up dialog.
    queuedDialogs=Math.max(0,queuedDialogs-1);
   }else if(a.type==='clickDialogOption'){
    queuedDialogs=Math.max(0,queuedDialogs-1);
   }
   return {success:true};
  },
  bot:{
   openBank:async()=>{openBankCalls++;bankOpen=true;return {success:true};},
  },
 };
 const step=()=>{
  tick++;
  if(queuedBanker&&queuedDialogs===0&&!bankOpen){bankOpen=true;queuedBanker=false;}
  for(const cb of [...listeners])cb();
 };
 let done=false;
 const p=ensureBankOpen(s as any,{timeoutTicks:12}).finally(()=>{done=true;});
 for(let k=0;k<16&&!done;k++){
  for(let m=0;m<6;m++)await Promise.resolve();
  if(!done)step();
 }
 expect(await p).toEqual({ok:true,opened:true});
 expect(openBankCalls).toBe(0);
 expect(directCalls.map(c=>c.type)).toEqual([
  'interactNpc','clickDialogOption','clickDialogOption','clickDialogOption','clickDialogOption','clickDialogOption','clickDialogOption',
 ]);
});

test('tryOpenBankerNpc does not treat a leaveBank tick stale bank.isOpen as already open', async () => {
 const {leaveBank,tryOpenBankerNpc}=await import('../src/bank-trip');
 let tick=10,bankOpen=true;
 const listeners=new Set<()=>void>();
 const s={
  tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return ()=>listeners.delete(cb);},
  sdk:{
   getState:()=>({
    tick,
    player:{worldX:2655,worldZ:3283,level:0},
    bank:{isOpen:bankOpen,items:[]},
    interface:{isOpen:bankOpen},
    nearbyNpcs:[{index:3572,name:'Banker',x:2657,z:3283,tileX:2657,tileZ:3283,distance:2,optionsWithIndex:[{text:'Bank',opIndex:3}]}],
   }),
  },
  direct:async()=>({success:true}),
 };
 await leaveBank(s);
 // Without a waitUntilFn, stale bank.isOpen on the leave tick must return false (not true).
 expect(await tryOpenBankerNpc({ ...s, onTick: undefined as any } as any)).toBe(false);
 // With onTick, tryOpenBankerNpc must wait past the leave tick rather than returning true immediately at tick 10.
 let resolved:boolean|undefined;
 const p=tryOpenBankerNpc(s as any,{timeoutTicks:2}).then(v=>{resolved=v;return v;});
 await Promise.resolve();
 await Promise.resolve();
 expect(resolved).toBeUndefined();
 tick=11;bankOpen=true;
 for(const cb of [...listeners])cb();
 expect(await p).toBe(true);
});

test('tryOpenBankerNpc waits past sentTick so a single level-up modal closed by OpNpc does not send a refused ResumePauseButton', async () => {
 const {tryOpenBankerNpc}=await import('../src/bank-trip');
 // Qual #15 s7 t=165424 at Falador West Bank (2945,3368): a single Herblore level-up modal was open when APNPC3
 // fired; OpNpcHandler closes the modal and opens the bank on sentTick, so clickDialogOption on sentTick is refused.
 let tick=10,bankOpen=false,dialogOpen=true;
 const directCalls:any[]=[];
 const listeners=new Set<()=>void>();
 const s={
  tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return ()=>listeners.delete(cb);},
  sdk:{
   getState:()=>({
    tick,
    player:{worldX:2945,worldZ:3368,level:0},
    bank:{isOpen:bankOpen,items:[]},
    dialog:{isOpen:dialogOpen,pageId:'lvl:1',options:[{index:0,text:'Click here to continue'}]},
    nearbyNpcs:[{index:3167,name:'Banker',x:2945,z:3366,tileX:2945,tileZ:3366,distance:2,optionsWithIndex:[{text:'Bank',opIndex:3}]}],
   }),
  },
  direct:async(a:any)=>{
   directCalls.push({tick,...a});
   return {success:true};
  },
 };
 const p=tryOpenBankerNpc(s as any,{timeoutTicks:3});
 for(let m=0;m<6;m++)await Promise.resolve();
 // Same tick as send: must NOT fire clickDialogOption behind interactNpc.
 expect(directCalls.map(c=>c.type)).toEqual(['interactNpc']);
 // Next tick: server processed OpNpc, closed the single level-up modal, and opened the bank.
 tick=11;dialogOpen=false;bankOpen=true;
 for(const cb of [...listeners])cb();
 expect(await p).toBe(true);
 expect(directCalls.map(c=>c.type)).toEqual(['interactNpc']);
});
