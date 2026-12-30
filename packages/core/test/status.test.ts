import { expect, test } from 'bun:test';
import { readFileSync, rmSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readStatusFile } from '../src/practice-paths';
import { startStatus, noteStatusLine, clearStatusLine, activeStatusPhase, resultCounters } from '../src/status';
import {equipmentObserved,setEquipmentObserved} from '../src/container-observation';
import {beginSessionAttempt,accountDir} from '../src/session-lifecycle';

test.each(['confirmed','held','changed','invalidated','empty','unknown'])('saved equipment keeps only an actual matching observation after logout: %s',mode=>{
 const name=`Eq${process.pid}${mode.slice(0,1)}`,server='localhost:8888',file=resolve(import.meta.dir,'../../../.practice/sim/status',name+'.json');
 const attempt=beginSessionAttempt({account:name,server}),client={ingame:true},callbacks:(()=>void)[]=[];
 const state:any={equipment:mode==='empty'||mode==='unknown'?[]:[{slot:3,id:1277,name:'Bronze sword',count:1}],inventory:[],skills:[]};
 setEquipmentObserved(client,mode!=='unknown');
 const session:any={name,client,lifecycle:attempt,sdk:{getState:()=>state},tick:()=>1,onTick:(cb:()=>void)=>{callbacks.push(cb);return()=>{};}};
 const status=startStatus(session,server),flush=()=>{for(let i=0;i<5;i++)callbacks.forEach(cb=>cb());};
 try{
  if(mode==='invalidated'){setEquipmentObserved(client,false);flush();}
  if(mode==='changed')state.equipment[0].id=1291;
  client.ingame=false;setEquipmentObserved(client,false);
  if(mode!=='held'){attempt.record('ended','logged-out');attempt.record('logout','logged-out');}
  status.stop();const saved=JSON.parse(readFileSync(file,'utf8'));
  expect(saved.equipmentObserved).toBe(mode==='confirmed'||mode==='empty');
  expect(equipmentObserved(client)).toBe(false);
 }finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});const path=accountDir(name,server);expect(path.startsWith(resolve(import.meta.dir,'../../../.practice/sim/session-lifecycle'))).toBe(true);rmSync(path,{recursive:true,force:true});}
});

test('a bank visit between writes keeps an identified snapshot after close', async () => {
    const name = `StatusTest${process.pid}`;
    const file = resolve(import.meta.dir, '../../../.practice/sim/status', `${name}.json`);
    const state: any = { bank: { isOpen: false, items: [] }, inventory: [], skills: [] };
    const s: any = { name, bankObservation:()=>state.bank.isOpen&&state.bank.items.length?{generation:1,at:Date.now(),items:state.bank.items}:null, sdk: { getState: () => state }, tick: () => 1, onTick: () => () => {}, bot: { closeBank: async () => { state.bank = { isOpen:true,items:[] }; } } };
    const status = startStatus(s, 'localhost:8888');
    try {
        state.bank = { isOpen: true, items: [{ id:1779,name:'Flax',count:81 }] };
        await s.bot.closeBank();
        status.stop();
        const doc=JSON.parse(readFileSync(file,'utf8'));
        expect(doc.bank).toEqual([{id:1779,baseId:1779,name:'Flax',count:81}]);
        expect(doc.bankAt).toBeGreaterThan(0);
    } finally { status.stop(); rmSync(file,{force:true}); rmSync(file+'.tmp',{force:true}); }
});

test('status links its exact lifecycle attempt and keeps every existing field; no attempt stays null', () => {
    const name = `StatusLife${process.pid}`;
    const file = resolve(import.meta.dir, '../../../.practice/sim/status', `${name}.json`);
    const state: any = { inventory: [], skills: [] };
    const base: any = { name, sdk: { getState: () => state }, tick: () => 1, onTick: () => () => {} };
    try {
        startStatus(base, 'localhost:8888').stop();
        const plain = JSON.parse(readFileSync(file, 'utf8'));
        expect(plain.sessionAttemptId).toBeNull();
        startStatus({ ...base, lifecycle: { attemptId: '1793249737408-1-1' } } as any, 'localhost:8888').stop();
        const linked = JSON.parse(readFileSync(file, 'utf8'));
        expect(linked.sessionAttemptId).toBe('1793249737408-1-1');
        const { sessionAttemptId: _a, at: _b, started: _c, ...rest } = linked, { sessionAttemptId: _d, at: _e, started: _f, ...plainRest } = plain;
        expect(rest).toEqual(plainRest);
        expect(Object.keys(linked)).toEqual(Object.keys(plain));
    } finally { rmSync(file, { force: true }); rmSync(file + '.tmp', { force: true }); }
});

test('status keeps bank unknown until ready, accepts a real empty update and retains it through close', async () => {
    const name=`StatusReady${process.pid}`;
    const file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
    const state:any={bank:{isOpen:true,items:[]},inventory:[],skills:[]};
    let observed:any=null;
    const callbacks:(()=>void)[]=[];
    const session:any={name,sdk:{getState:()=>state},tick:()=>1,bankObservation:()=>observed,
        onTick:(cb:()=>void)=>{callbacks.push(cb);return()=>{};},bot:{closeBank:async()=>{observed=null;}}};
    const status=startStatus(session,'localhost:8888');
    const read=()=>JSON.parse(readFileSync(file,'utf8'));
    const flush=()=>{for(let i=0;i<5;i++)callbacks.forEach(cb=>cb());};
    try {
        expect(read().bank).toBeNull();expect(read().bankAt).toBeNull();expect(status.bankView()).toBeNull();
        observed={generation:1,at:1000,items:[{id:1779,name:'Flax',count:81}]};flush();
        expect(read().bank[0].count).toBe(81);expect(read().bankAt).toBe(1000);
        // The closed bank keeps its last view for a later quest sweep (sweep.ts sweepBankView).
        observed=null;flush();expect(read().bank[0].count).toBe(81);expect(status.bankView()).toEqual([{id:1779,count:81}]);
        observed={generation:2,at:2000,items:[]};flush();
        expect(read().bank).toEqual([]);expect(read().bankAt).toBe(2000);
        await session.bot.closeBank();flush();status.stop();
        expect(read().bank).toEqual([]);expect(read().bankAt).toBe(2000);
    } finally {status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('restart keeps only prior observed bank data and timestamp; a ready empty update replaces it', () => {
    const name=`StatusPrior${process.pid}`;
    const folder=resolve(import.meta.dir,'../../../.practice/sim/status');mkdirSync(folder,{recursive:true});
    const file=resolve(folder,`${name}.json`),at=Date.now()-60_000;
    const bank=[{id:1780,baseId:1779,name:'Flax',count:81}];
    writeFileSync(file,JSON.stringify({name:name.toLowerCase(),server:'localhost:8888',at:at+1,bank,bankAt:at,
        phase:'prior-phase-only',result:'fail prior-result-only',ledger:{xp:999},started:1}));
    let observed:any=null;const callbacks:(()=>void)[]=[];
    const session:any={name,sdk:{getState:()=>({inventory:[],skills:[]})},tick:()=>1,bankObservation:()=>observed,
        onTick:(cb:()=>void)=>{callbacks.push(cb);return()=>{};}};
    const status=startStatus(session,'localhost:8888',()=>({idle:0}));
    const read=()=>JSON.parse(readFileSync(file,'utf8'));
    try {
        expect(read().bank).toEqual(bank);expect(read().bankAt).toBe(at);expect(status.bankView()).toEqual([{id:1780,count:81}]);
        expect(read().result).not.toBe('fail prior-result-only');expect(read().phase).not.toBe('prior-phase-only');
        expect(read().ledger).toEqual({idle:0});expect(read().started).toBeGreaterThan(at);
        const currentAt=Date.now();observed={generation:1,at:currentAt,items:[]};
        for(let i=0;i<5;i++)callbacks.forEach(cb=>cb());
        expect(read().bank).toEqual([]);expect(read().bankAt).toBe(currentAt);
    } finally {status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test.each(['json','name','server','future-bank','future-status','bad-id','bad-count','bad-name'])('prior bank rejects corrupt or foreign evidence: %s', kind => {
    const name=`BadPrior${process.pid}${kind.replace(/-/g,'')}`;
    const folder=resolve(import.meta.dir,'../../../.practice/sim/status');mkdirSync(folder,{recursive:true});
    const file=resolve(folder,`${name}.json`),at=Date.now()-60_000;
    const prior:any={name,server:'localhost:8888',at:at+1,bankAt:at,bank:[{id:1779,baseId:1779,name:'Flax',count:81}]};
    if(kind==='name')prior.name='Foreign';if(kind==='server')prior.server='rs-sdk-demo.fly.dev';
    if(kind==='future-bank')prior.bankAt=Date.now()+60_000;if(kind==='future-status')prior.at=Date.now()+60_000;
    if(kind==='bad-id')prior.bank[0].id=-1;if(kind==='bad-count')prior.bank[0].count=-1;
    if(kind==='bad-name')prior.bank[0].name='';
    writeFileSync(file,kind==='json'?'{':JSON.stringify(prior));
    const session:any={name,sdk:{getState:()=>({})},tick:()=>1,onTick:()=>()=>{}};
    const status=startStatus(session,'localhost:8888');
    try {const result=JSON.parse(readFileSync(file,'utf8'));expect(result.bank).toBeNull();expect(result.bankAt).toBeNull();}
    finally {status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('equipment retains worn slots and conserves inventory-to-worn assets without leaking item metadata',()=>{
    const name=`StatusEquip${process.pid}`,file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
    const gear=[{id:1277,name:'Bronze sword',count:1,slot:0},{id:1171,name:'Wooden shield',count:1,slot:1}];
    const state:any={inventory:gear.map(i=>({...i})),equipment:[],skills:[],password:'STATUS_TEST_PRIVATE'};
    const callbacks:(()=>void)[]=[];
    const session:any={name,sdk:{getState:()=>state},tick:()=>1,onTick:(cb:()=>void)=>{callbacks.push(cb);return()=>{};}};
    const status=startStatus(session,'localhost:8888');
    const read=()=>JSON.parse(readFileSync(file,'utf8'));
    const flush=()=>{for(let i=0;i<5;i++)callbacks.forEach(cb=>cb());};
    const totals=(doc:any)=>[1277,1171].map(id=>[id,[...doc.inventory,...doc.equipment].filter((i:any)=>i.id===id).reduce((n:number,i:any)=>n+i.count,0)]);
    try{
        const before=read();expect(before.equipment).toEqual([]);
        state.inventory=[];state.equipment=gear.map((i,n)=>({...i,slot:n===0?3:5,password:'STATUS_TEST_PRIVATE',optionsWithIndex:[{text:'Remove',opIndex:1}]}));flush();
        const after=read();
        expect(after.equipment).toEqual([{slot:3,id:1277,baseId:1277,name:'Bronze sword',count:1},{slot:5,id:1171,baseId:1171,name:'Wooden shield',count:1}]);
        expect(totals(after)).toEqual(totals(before));expect(after.inventory).toEqual([]);
        expect(JSON.stringify(after)).not.toContain('STATUS_TEST_PRIVATE');expect(JSON.stringify(after)).not.toContain('optionsWithIndex');expect(JSON.stringify(after)).not.toContain('password');
    }finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('inventory status preserves valid SDK positions without changing its item whitelist',()=>{
    const name=`StatusInvSlots${process.pid}`,file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
    const inventory=[{slot:27,id:1779,name:'Flax',count:2,password:'PRIVATE_ITEM',optionsWithIndex:[{text:'Use'}]},
        {slot:0,id:1780,name:'Flax (noted)',count:3}, {slot:4,id:995,name:'Coins',count:5}];
    const session:any={name,sdk:{getState:()=>({inventory,skills:[]})},tick:()=>1,onTick:()=>()=>{}};
    const status=startStatus(session,'localhost:8888');
    try{
        const doc=JSON.parse(readFileSync(file,'utf8'));
        expect(doc.inventory).toEqual([{slot:27,id:1779,baseId:1779,name:'Flax',count:2},
            {slot:0,id:1780,baseId:1779,name:'Flax (noted)',count:3},{slot:4,id:995,baseId:995,name:'Coins',count:5}]);
        expect(JSON.stringify(doc.inventory)).not.toContain('PRIVATE_ITEM');expect(JSON.stringify(doc.inventory)).not.toContain('optionsWithIndex');
    }finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('invalid or missing inventory positions do not remove valid item rows or claim a guessed position',()=>{
    const name=`StatusInvLegacy${process.pid}`,file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
    const slots=[undefined,null,-1,28,1.5,'3',NaN,Infinity,0,27];
    const inventory=slots.map((slot,n)=>({slot,id:995,name:'Coins',count:n+1}));
    const session:any={name,sdk:{getState:()=>({inventory,skills:[]})},tick:()=>1,onTick:()=>()=>{}};
    const status=startStatus(session,'localhost:8888');
    try{
        const rows=JSON.parse(readFileSync(file,'utf8')).inventory;expect(rows).toHaveLength(slots.length);
        expect(rows.map((i:any)=>i.count)).toEqual(slots.map((_s,n)=>n+1));
        for(let n=0;n<8;n++)expect(Object.hasOwn(rows[n],'slot')).toBe(false);
        expect(rows[8].slot).toBe(0);expect(rows[9].slot).toBe(27);
    }finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});
test('missing or malformed equipment is unknown, while an explicit empty SDK array remains empty',()=>{
    const name=`StatusEquipUnknown${process.pid}`,file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
    const state:any={inventory:[],skills:[]},callbacks:(()=>void)[]=[];
    const session:any={name,sdk:{getState:()=>state},tick:()=>1,onTick:(cb:()=>void)=>{callbacks.push(cb);return()=>{};}};
    const status=startStatus(session,'localhost:8888');
    const read=()=>JSON.parse(readFileSync(file,'utf8'));
    const flush=()=>{for(let i=0;i<5;i++)callbacks.forEach(cb=>cb());};
    try{
        expect(read().equipment).toBeNull();
        for(const raw of [null,{},[{id:1277,name:'Bronze sword',count:1}], [{slot:3,id:1277,name:'Bronze sword',count:0}]]){state.equipment=raw;flush();expect(read().equipment).toBeNull();}
        state.equipment=[];flush();expect(read().equipment).toEqual([]);
        delete state.equipment;flush();expect(read().equipment).toBeNull();
    }finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('long cow RESULT retains late efficiency counters and isolates two hosted actors from global logs',()=>{
    const a=`StatusLongA${process.pid}`,b=`StatusLongB${process.pid}`,folder=resolve(import.meta.dir,'../../../.practice/sim/status');
    const long='RESULT ok mode=cow ok=true creditedKills=9 banked={"hide":9,"bones":9,"beef":9} trainSkill=Defence targetLevel=null startLevel=76 finalLevel=76 selectedXp=7200 attackXp=0 damageXp=7200 eaten=0 bankTrips=3 hpMin=70 died=false lifeId=1 respawns=0 ticks=417 preserved=true targetMet=true partial=false stop=max-kills failure=- diagnostics=[] bankProfile=north foodMode=banked healthCutoff=false walkTicks=173 walkedTiles=334 detourTiles=211 doorInteractions=2 houseInteractions=0 maxPackSlots=27 bankDistances=[45] walkLegs=[{"detail":"walkTicks=999 houseInteractions=999 maxPackSlots=999"}]';
    expect(long.indexOf('walkTicks=173')).toBeGreaterThan(300);
    const session=(name:string):any=>({name,sdk:{getState:()=>({inventory:[],equipment:[],skills:[]})},tick:()=>1,onTick:()=>()=>{}});
    const sa=startStatus(session(a),'localhost:8888'),sb=startStatus(session(b),'localhost:8888');
    noteStatusLine(a,long);noteStatusLine(b,'MILESTONE waiting for own work');
    const read=(name:string)=>JSON.parse(readFileSync(resolve(folder,`${name}.json`),'utf8'));
    try{
        console.log('RESULT ok globalOnly=888 walkTicks=999');sa.stop();sb.stop();
        const first=read(a),second=read(b);
        expect(first.result).toBe(long.slice(7,300));expect(first.result.length).toBeLessThanOrEqual(300);
        expect(first.counters.walkTicks).toBe(173);expect(first.counters.houseInteractions).toBe(0);expect(first.counters.maxPackSlots).toBe(27);
        expect(first.counters.globalOnly).toBeUndefined();expect(second.result).toBe('');expect(second.counters).toEqual({});
        noteStatusLine(b,'RESULT ok ticks=10 walkTicks=17 maxPackSlots=3');sb.stop();sa.stop();
        expect(read(b).counters).toEqual({ticks:10,walkTicks:17,maxPackSlots:3});expect(read(a).counters.walkTicks).toBe(173);
    }finally{sa.stop();sb.stop();for(const name of [a,b]){rmSync(resolve(folder,`${name}.json`),{force:true});rmSync(resolve(folder,`${name}.json.tmp`),{force:true});}}
});

test('short standalone result stays unchanged with finite scalar counter shape',()=>{
    const name=`StatusShort${process.pid}`,file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
    const session:any={name,sdk:{getState:()=>({})},tick:()=>1,onTick:()=>()=>{}};
    const status=startStatus(session,'localhost:8888');
    try{console.log('RESULT ok ticks=4 eaten=0');status.stop();const doc=JSON.parse(readFileSync(file,'utf8'));expect(doc.result).toBe('ok ticks=4 eaten=0');expect(doc.counters).toEqual({ticks:4,eaten:0});}
    finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('counter parser ignores nested/quoted diagnostics, malformed/nonfinite numbers and duplicate overwrites',()=>{
    expect(resultCounters('ok walkTicks=173 nested={"text":"walkTicks=999 maxPackSlots=99"} list=[{"text":"houseInteractions=7"}] memo="maxPackSlots=88" houseInteractions=0 maxPackSlots=27 walkTicks=999 bad=NaN huge=1e999 malformed=1.2.3 neg=-1.5 small=1e2'))
        .toEqual({walkTicks:173,houseInteractions:0,maxPackSlots:27,neg:-1.5,small:100});
});

test('counter parsing is capped at16KiB of UTF8 and drops a truncated numeric token',()=>{
    expect(resultCounters('ok first=1 '+'é '.repeat(6000)+'beyond=2')).toEqual({first:1});
    const prefix='ok ticks=1 ',tail='tail=';
    const text=prefix+' '.repeat(16*1024-prefix.length-tail.length-2)+tail+'123456 trailing=2';
    expect(resultCounters(text)).toEqual({ticks:1});
});

 test('status writes passive per-account journal colours without sending actions',()=>{
 const name=`QuestStatus${process.pid}`,file=resolve(import.meta.dir,'../../../.practice/sim/status',`${name}.json`);
 const s:any={name,sdk:{getState:()=>({skills:[],inventory:[]})},tick:()=>1,onTick:()=>()=>{},client:{ingame:true,ifType:(id:number)=>({colour:id===7333?0x00f800:0xff0000})}};
 const status=startStatus(s,'localhost:8888');
 try {const doc=JSON.parse(readFileSync(file,'utf8'));expect(doc.quests).toHaveLength(77);expect(doc.quests.filter((q:any)=>q.state==='complete')).toEqual([{id:7333,name:"Cook's Assistant",state:'complete'}]);expect(doc.quests.filter((q:any)=>q.state==='unknown')).toHaveLength(76);}
 finally{status.stop();rmSync(file,{force:true});rmSync(file+'.tmp',{force:true});}
});

test('clearStatusLine removes inactive hosted entries while preserving active sessions', () => {
    const name = `ClearLine${process.pid}`;
    const file = resolve(import.meta.dir, '../../../.practice/sim/status', `${name}.json`);
    noteStatusLine(name, 'MILESTONE step-1');
    expect(activeStatusPhase(name)).toBe('step-1');
    clearStatusLine(name);
    expect(activeStatusPhase(name)).toBeNull();

    const s: any = { name, sdk: { getState: () => ({ inventory: [], skills: [] }) }, tick: () => 1, onTick: () => () => {} };
    const status = startStatus(s, 'localhost:8888');
    try {
        noteStatusLine(name, 'MILESTONE active-step');
        clearStatusLine(name);
        expect(activeStatusPhase(name)).toBe('active-step');
    } finally {
        status.stop();
        clearStatusLine(name);
        expect(activeStatusPhase(name)).toBeNull();
        rmSync(file, { force: true });
        rmSync(file + '.tmp', { force: true });
    }
});

test('savedEquipmentReady caches confirmed logout proof per attemptId across repeated payload builds', () => {
    const name = `EqCache${process.pid}`, server = 'localhost:8888';
    const file = resolve(import.meta.dir, '../../../.practice/sim/status', `${name}.json`);
    const attempt = beginSessionAttempt({ account: name, server });
    const client: any = { ingame: true };
    const callbacks: (() => void)[] = [];
    const state: any = { equipment: [{ slot: 3, id: 1277, name: 'Bronze sword', count: 1 }], inventory: [], skills: [] };
    setEquipmentObserved(client, true);
    const session: any = { name, client, lifecycle: attempt, sdk: { getState: () => state }, tick: () => 1, onTick: (cb: () => void) => { callbacks.push(cb); return () => {}; } };
    const status = startStatus(session, server);
    const flush = () => { for (let i = 0; i < 5; i++) callbacks.forEach(cb => cb()); };
    try {
        flush();
        client.ingame = false;
        setEquipmentObserved(client, false);
        attempt.record('ended', 'logged-out');
        attempt.record('logout', 'logged-out');
        flush();
        expect(JSON.parse(readFileSync(file, 'utf8')).equipmentObserved).toBe(true);
        // Removing lifecycle proof after confirmation still preserves the cached result for this attemptId.
        const path = accountDir(name, server);
        rmSync(path, { recursive: true, force: true });
        status.stop();
        expect(JSON.parse(readFileSync(file, 'utf8')).equipmentObserved).toBe(true);
    } finally {
        status.stop();
        rmSync(file, { force: true });
        rmSync(file + '.tmp', { force: true });
        rmSync(accountDir(name, server), { recursive: true, force: true });
    }
});

test('live startStatus keeps updating after a mid-session bankChanged event and flushes on stop', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'status-live-bank-'));
    const name = `LiveBank${process.pid}`;
    const file = join(dir, `${name}.json`);
    const callbacks: (() => void)[] = [];
    let currentTick = 1;
    let observed: { generation: number; at: number; items: { id: number; name: string; count: number }[] } | null = null;
    const session: any = {
        name,
        sdk: { getState: () => ({ skills: [], inventory: [] }) },
        tick: () => currentTick,
        bankObservation: () => observed,
        onTick: (cb: () => void) => { callbacks.push(cb); return () => {}; },
    };
    const status = startStatus(session, 'rs-sdk-demo.fly.dev', undefined, undefined, { dir });
    try {
        currentTick = 2;
        observed = { generation: 1, at: Date.now(), items: [{ id: 995, name: 'Coins', count: 5 }] };
        callbacks.forEach(cb => cb());

        currentTick = 24;
        for (let i = 0; i < 12; i++) callbacks.forEach(cb => cb());
        await status.drain();

        const mid = JSON.parse(readFileSync(file, 'utf8'));
        expect(mid.bank).toEqual([{ id: 995, baseId: 995, name: 'Coins', count: 5 }]);
        expect(mid.tick).toBeGreaterThanOrEqual(24);

        currentTick = 36;
        noteStatusLine(name, 'RESULT ok done');
        status.stop();
        const afterStop = JSON.parse(readFileSync(file, 'utf8'));
        expect(afterStop.tick).toBe(36);
        expect(afterStop.result).toBe('ok done');
    } finally {
        status.stop();
        clearStatusLine(name);
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a reader sees the account as it is now: the session while it is open, and its last row when that did not reach the disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'status-now-')), name = `StatusNow${process.pid}`, file = join(dir, `${name}.json`);
    const state: any = { inventory: [{ id: 995, name: 'Coins', count: 50 }], equipment: [], skills: [] };
    const session: any = { name, sdk: { getState: () => state }, tick: () => 1, onTick: () => () => {} };
    const old = Date.now() - 1, disk = () => JSON.parse(readFileSync(file, 'utf8'));
    const status = startStatus(session, 'w1.example', undefined, undefined, { dir });
    try {
        state.inventory = [];
        expect(disk().inventory[0].count).toBe(50);
        expect(readStatusFile(file).inventory).toEqual([]);
        // The folder is away at the end of the session, so the file later holds the row from before it.
        state.inventory = [{ id: 1513, name: 'Magic logs', count: 12 }];
        rmSync(dir, { recursive: true, force: true });
        status.stop();
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, JSON.stringify({ name, at: old, inventory: [] }));
        expect(readStatusFile(file).inventory[0].count).toBe(12);
        expect(disk().inventory[0].count).toBe(12);
        // The next row comes from another process.
        writeFileSync(file, JSON.stringify({ name, at: Date.now() + 1, inventory: [] }));
        expect(readStatusFile(file).inventory).toEqual([]);
    } finally { status.stop(); rmSync(dir, { recursive: true, force: true }); }
});
