import {expect,test} from 'bun:test';
import {depositAllFast,depositFast,depositTargetIds,openBankFast,parsePackKeep,withdrawFast,withdrawManyFast,withdrawPackKeep} from '../src/bank-fast';
import {BANK_BATCH_MAX} from '../src/bank-trip';

type Row={slot:number;id:number;name:string;count:number};
const NAMES:Record<number,string>={946:'Knife',1511:'Logs',377:'Raw lobster',371:'Raw swordfish',311:'Harpoon',995:'Coins',314:'Feather',1275:'Rune pickaxe'};

// In-process bank double: direct packets land at the next tick, at most BANK_BATCH_MAX a tick, and the bot
// methods record every slow SDK call so a test can prove the fast path made none.
function harness(o:{bank:Omit<Row,'name'>[];inv:Omit<Row,'name'>[];open?:boolean;direct?:boolean;stackable?:number[]}){
 let tick=0,open=o.open??true;
 const named=(r:Omit<Row,'name'>):Row=>({...r,name:NAMES[r.id]??`item ${r.id}`});
 const bank=o.bank.map(named);
 const inv:(Row|null)[]=Array(28).fill(null);
 for(const r of o.inv)inv[r.slot]=named(r);
 const stack=new Set(o.stackable??[995,314]);
 const inbox:any[]=[];const packets:{tick:number;a:any}[]=[];const slow:string[]=[];
 const listeners=new Set<()=>void>();
 const invRows=()=>inv.filter((r):r is Row=>!!r&&r.count>0).map(r=>({...r}));
 const put=(id:number,n:number)=>{
  if(stack.has(id)){const ex=inv.find(r=>r?.id===id);if(ex){ex.count+=n;return;}const f=inv.findIndex(r=>!r);if(f>=0)inv[f]=named({slot:f,id,count:n});return;}
  for(let k=0;k<n;k++){const f=inv.findIndex(r=>!r);if(f<0)return;inv[f]=named({slot:f,id,count:1});}
 };
 const take=(id:number,n:number)=>{
  let rem=n===-1?Number.MAX_SAFE_INTEGER:n,moved=0;
  for(let i=0;i<28&&rem>0;i++){const r=inv[i];if(!r||r.id!==id)continue;const t=Math.min(rem,r.count);r.count-=t;rem-=t;moved+=t;if(r.count<=0)inv[i]=null;}
  if(moved){const b=bank.find(x=>x.id===id);if(b)b.count+=moved;else bank.push(named({slot:bank.length,id,count:moved}));}
  return moved;
 };
 const give=(row:Row,n:number)=>{const free=inv.filter(r=>!r).length;let want=n===-1?row.count:Math.min(n,row.count);if(!stack.has(row.id))want=Math.min(want,free);if(want>0){row.count-=want;put(row.id,want);}return Math.max(0,want);};
 const s:any={
  tick:()=>tick,
  onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  sdk:{
   getState:()=>({bank:{isOpen:open,noteMode:false,items:bank.filter(b=>b.count>0).map(b=>({...b}))},inventory:invRows()}),
   findInventoryItem:(p:string|RegExp)=>invRows().filter(r=>(typeof p==='string'?new RegExp(p,'i'):p).test(r.name)).sort((a,b)=>a.name.length-b.name.length)[0]??null,
   findBankItem:(p:string|RegExp)=>bank.filter(r=>r.count>0&&(typeof p==='string'?new RegExp(p,'i'):p).test(r.name)).sort((a,b)=>a.name.length-b.name.length)[0]??null,
  },
  bot:{
   openBank:async()=>{slow.push('openBank');open=true;return{success:true};},
   depositItem:async(t:Row,n=-1)=>{slow.push(`depositItem ${t.id} ${n}`);const m=take(t.id,n);return{success:m>0,amountDeposited:m};},
   withdrawItem:async(t:Row,n=1)=>{slow.push(`withdrawItem ${t.id} ${n}`);const row=bank.find(b=>b.id===t.id)!;const m=give(row,n);return{success:m>=n||n===-1,amountWithdrawn:m};},
  },
 };
 if(o.direct!==false){
  s.directBurst=true;
  s.direct=async(a:any)=>{inbox.push(a);return{success:true};};
  s.bankObservation=()=>open?{generation:tick,at:tick,items:bank.map(b=>({...b}))}:null;
 }
 const flush=()=>{
  tick++;
  for(const a of inbox.splice(0,BANK_BATCH_MAX)){
   packets.push({tick,a});
   if(a.type==='bankDeposit'){const r=inv[a.slot];if(r)take(r.id,a.amount);}
   else if(a.type==='bankWithdraw'){const r=bank.find(b=>b.slot===a.slot);if(r)give(r,a.amount);}
  }
  for(const cb of [...listeners])cb();
 };
 const drive=async<T>(p:Promise<T>,max=20):Promise<T>=>{
  let done=false;const w=p.finally(()=>{done=true;});
  for(let k=0;k<max&&!done;k++){for(let m=0;m<6;m++)await Promise.resolve();if(!done)flush();}
  return w;
 };
 const held=(id:number)=>invRows().filter(r=>r.id===id).reduce((n,r)=>n+r.count,0);
 const banked=(id:number)=>bank.filter(r=>r.id===id).reduce((n,r)=>n+r.count,0);
 return {s,packets,slow,held,banked,drive};
}

test('depositAllFast banks every catch id in one tick and keeps the unlisted tool',async()=>{
 const h=harness({bank:[],inv:[{slot:0,id:311,count:1},...Array.from({length:20},(_,i)=>({slot:1+i,id:i%2?377:371,count:1}))]});
 const r=await h.drive(depositAllFast(h.s,[/^raw (lobster|swordfish)$/i]));
 expect(r).toMatchObject({success:true,amountDeposited:20});
 expect(h.held(311)).toBe(1);
 expect(h.banked(377)+h.banked(371)).toBe(20);
 expect(new Set(h.packets.map(p=>p.tick)).size).toBe(1);
 expect(h.slow).toEqual([]);
});

test('depositFast with an amount moves only that many and only the shortest name match',async()=>{
 const h=harness({bank:[],inv:[{slot:0,id:946,count:1},{slot:1,id:1511,count:1},{slot:2,id:1511,count:1},{slot:3,id:1511,count:1}]});
 const r=await h.drive(depositFast(h.s,1511,2));
 expect(r).toMatchObject({success:true,amountDeposited:2});
 expect(h.held(1511)).toBe(1);
 expect(h.held(946)).toBe(1);
 expect(depositTargetIds(h.s.sdk.getState().inventory,/^(knife|logs)$/i).sort((a,b)=>a-b)).toEqual([946,1511]);
 expect(await h.drive(depositFast(h.s,/^(knife|logs)$/i,1))).toMatchObject({success:true,amountDeposited:1});
 expect(h.held(1511)).toBe(0);
 expect(h.held(946)).toBe(1);
});

test('withdrawFast sends direct packets and reports a short bank as a failure',async()=>{
 const h=harness({bank:[{slot:0,id:995,count:40},{slot:1,id:946,count:1}],inv:[]});
 expect(await h.drive(withdrawFast(h.s,/^coins$/i,25))).toMatchObject({success:true,amountWithdrawn:25});
 expect(h.held(995)).toBe(25);
 const short=await h.drive(withdrawFast(h.s,{slot:0,id:995,name:'Coins',count:15},50));
 expect(short).toMatchObject({success:false,amountWithdrawn:15});
 expect(h.held(995)).toBe(40);
 expect(h.slow).toEqual([]);
 expect(h.packets.every(p=>p.a.type==='bankWithdraw')).toBe(true);
});

test('withdrawManyFast batches present items and names the missing ones',async()=>{
 const h=harness({bank:[{slot:0,id:946,count:1},{slot:1,id:1511,count:5}],inv:[]});
 const r=await h.drive(withdrawManyFast(h.s,[{id:946,amount:1},{id:1511,amount:1},{id:1275,amount:1}]));
 expect(r.missing).toEqual([1275]);
 expect(r.ok).toBe(false);
 expect(r.withdrawn).toEqual({946:1,1511:1});
 expect(new Set(h.packets.map(p=>p.tick)).size).toBe(1);
});

test('sessions without a direct channel fall back to the SDK calls with the same targets',async()=>{
 const h=harness({bank:[{slot:0,id:946,count:1}],inv:[{slot:0,id:377,count:1},{slot:1,id:371,count:1}],open:false,direct:false});
 expect((await openBankFast(h.s)).success).toBe(true);
 await depositAllFast(h.s,[377,371]);
 await withdrawFast(h.s,/^knife$/i,1);
 expect(h.slow).toEqual(['openBank','depositItem 377 -1','depositItem 371 -1','withdrawItem 946 1']);
 expect(h.held(946)).toBe(1);
 expect(h.packets).toEqual([]);
});

test('openBankFast makes no call when the bank is already open',async()=>{
 const h=harness({bank:[],inv:[]});
 expect(await openBankFast(h.s)).toMatchObject({ok:true,success:true});
 expect(h.slow).toEqual([]);
});

test('PACK_KEEP names the items that a row leaves in the pack, and the bank gives what it holds of them',async()=>{
 const {packKeepNeedsBank}=await import('../src/bank-fast');
 expect(parsePackKeep(undefined)).toEqual([]);
 expect(parsePackKeep('563:1,556:3')).toEqual([{id:563,amount:1},{id:556,amount:3}]);
 expect(parsePackKeep('329|333|1891|1893:4')).toEqual([{id:329,alts:[333,1891,1893],amount:4}]);
 for(const bad of['563','563:0','law:1','563:1.5','329|:4','|329:4','329|bad:4','329:4:1'])expect(()=>parsePackKeep(bad)).toThrow('PACK_KEEP');
 const h=harness({bank:[{slot:0,id:995,count:50},{slot:1,id:946,count:1}],inv:[{slot:0,id:995,count:8}]});
 await h.drive(withdrawPackKeep(h.s,parsePackKeep('995:20,946:2,1275:1')));
 expect(h.s.sdk.getState().inventory.map((i:{id:number;count:number})=>[i.id,i.count])).toEqual([[995,20],[946,1]]);
 const packets=h.packets.length;
 await h.drive(withdrawPackKeep(h.s,parsePackKeep('995:20,946:1')));
 expect(h.packets.length).toBe(packets);

 const foodKeep=parsePackKeep('329|333|1891|1893:4');
 expect(packKeepNeedsBank(foodKeep,[{id:333,count:4}],[{id:329,count:10}])).toBe(false);
 expect(packKeepNeedsBank(foodKeep,[{id:333,count:2}],[{id:329,count:1}])).toBe(true);
 expect(packKeepNeedsBank(foodKeep,[{id:333,count:2}],[{id:995,count:10}])).toBe(false);
 const mf=harness({bank:[{slot:0,id:329,count:2},{slot:1,id:333,count:5}],inv:[{slot:0,id:1891,count:1}]});
 await mf.drive(withdrawPackKeep(mf.s,foodKeep));
 expect(mf.s.sdk.getState().inventory.map((i:{id:number;count:number})=>[i.id,i.count])).toEqual([[1891,1],[329,1],[329,1],[333,1]]);
 const prev=mf.packets.length;
 await mf.drive(withdrawPackKeep(mf.s,foodKeep));
 expect(mf.packets.length).toBe(prev);
});
