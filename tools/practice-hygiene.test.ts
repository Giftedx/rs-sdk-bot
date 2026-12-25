import {test,expect} from 'bun:test';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,rmSync,symlinkSync,utimesSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {classify,scan,counts,archiveThenDelete,GRACE_MS,scanFleetOrders,applyFleetMoves,fleetOrdersDir,parseWorktreeList,scanPrunableWorktrees,applyWorktreePrune,scanGenerated,archiveGenerated,citedEntries,type GitRunner} from './practice-hygiene';

const now=1_800_000_000_000,old=now-2*GRACE_MS,named=new Set(['flrcvxkeep','trousersnake']);

test('a scratch folder matches only the mkdtemp name of a known writer',()=>{
 expect(classify('recovery-permit-002UoO',false,undefined,old,now,named)).toBe('scratch-dir');
 expect(classify('session-recovery-01Xl5H',false,undefined,old,now,named)).toBe('scratch-dir');
 expect(classify('recovery-cli-refusal-13AfK5',false,undefined,old,now,named)).toBe('scratch-dir');
 expect(classify('recovery-stop-01iTpd',false,undefined,old,now,named)).toBe('scratch-dir');
 for(const keep of ['recovery-tmp','session-recovery-tmp1','recovery-permit-','session-recovery'])expect(classify(keep,false,undefined,old,now,named)).toBeNull();
 expect(classify('recovery-permit-002UoO',true,'x',old,now,named)).toBeNull();
});

test('an entry newer than the grace period stays',()=>{
 expect(classify('recovery-permit-002UoO',false,undefined,now-1000,now,named)).toBeNull();
 expect(classify('stop-flrcvx070j16',true,'native recovery proof stop 1 u',now-1000,now,named)).toBeNull();
});

test('a stop file goes only for a generated fixture account with plain test text',()=>{
 for(const n of ['stop-flrcvx04wf16','stop-flcowx14g34','stop-fb1x28k11','stop-rngex0z601'])expect(classify(n,true,'native recovery proof stop 3156 id',old,now,named)).toBe('fixture-stop');
 // An owner stop: a real account name, JSON text, a name in a plan, or a name outside the fixture pattern.
 expect(classify('stop-UnloadMe',true,'{"owner":"codex"}',old,now,named)).toBeNull();
 expect(classify('stop-flrcvx04wf16',true,'{"owner":"codex","reason":"keep"}',old,now,named)).toBeNull();
 expect(classify('stop-flrcvxkeep',true,'native recovery proof stop 1 u',old,now,named)).toBeNull();
 expect(classify('stop-TrouserSnake',true,'swarm stopped',old,now,named)).toBeNull();
 expect(classify('stop-coordinator',true,'owner pause',old,now,named)).toBeNull();
 expect(classify('stop-swarm',true,'owner pause',old,now,named)).toBeNull();
 expect(classify('stop-flrcvx04wf16',false,undefined,old,now,named)).toBeNull();
 // Owner text on a fixture-pattern name stays: only a proof-generated first string goes.
 for(const [n,t] of [['stop-flrngxtry01','Owner stops this isolated qualification fixture because the run is obsolete'],['stop-flrcxf4g00','Root ends obsolete private PR163 proof'],['stop-flprocxtd001','Practice route defect: already at target'],['stop-fb1x28k11','native fixture allocation mismatch; stop owned test']])
  expect(classify(n!,true,t!,old,now,named)).toBeNull();
 for(const [n,t] of [['stop-flrcvx070j16','native recovery proof stop 12 id'],['stop-flrcvx0a1f16','native completed stop id']])
  expect(classify(n!,true,t!,old,now,named)).toBe('fixture-stop');
});

function fixtureRoot(){
 const root=mkdtempSync(join(tmpdir(),'practice-hygiene-')),prac=join(root,'.practice'),aged=Date.now()-2*GRACE_MS,age=(p:string)=>utimesSync(p,new Date(aged),new Date(aged));
 mkdirSync(prac);writeFileSync(join(root,'swarm.json'),JSON.stringify({jobs:[{account:'Planned',enabled:true}]}));
 for(const d of ['recovery-permit-aaaaaa','session-recovery-bbbbbb','recovery-tmp'])mkdirSync(join(prac,d));
 writeFileSync(join(prac,'recovery-permit-aaaaaa','x.json'),'{}');
 writeFileSync(join(prac,'stop-flrcvxaaa01'),'native recovery proof stop 1 u');
 writeFileSync(join(prac,'stop-Planned'),'swarm stopped');
 writeFileSync(join(prac,'stop-UnloadMe'),'{"owner":"x"}');
 writeFileSync(join(root,'fleet-note'),'');
 for(const f of readdirSync(prac))age(join(prac,f));
 return root;
}

test('scan, dry run and apply act on the leaked entries only and archive them first',()=>{
 const root=fixtureRoot(),archiveDir=join(root,'archive');
 try{
  const entries=scan(root,Date.now());
  expect(entries.map(e=>e.name).sort()).toEqual(['recovery-permit-aaaaaa','session-recovery-bbbbbb','stop-flrcvxaaa01'].sort());
  expect(counts(entries)).toEqual({'recovery-permit-*':1,'session-recovery-*':1,'stop-fixture':1});
  const r=archiveThenDelete(root,entries,archiveDir,'t');
  expect(r.deleted).toBe(3);expect(existsSync(r.archive)).toBe(true);
  const left=readdirSync(join(root,'.practice')).sort();
  expect(left).toEqual(['recovery-tmp','stop-Planned','stop-UnloadMe']);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("the recovery tests keep their scratch folders under one removed subfolder, not the .practice root",()=>{
 for(const file of ["session-recovery.test.ts","session-recovery-permit.test.ts"]){
  const text=readFileSync(join(import.meta.dir,"../packages/core/test",file),"utf8");
  expect(text).toContain("useScratch()");expect(text).not.toMatch(/mkdtempSync\(join\(fixtureRoot/);
 }
 const helper=readFileSync(join(import.meta.dir,"../packages/core/test/recovery-scratch.ts"),"utf8");
 expect(helper).toContain(".practice/recovery-tmp");expect(helper).toContain("afterAll");
});

test('fleet orders past their window move by month with their receipts; open and recent ones stay',()=>{
 const dir=mkdtempSync(join(tmpdir(),'fleet-orders-')),now=Date.parse('2026-11-18T00:00:00Z'),day=86_400_000;
 try{
  for(const d of ['orders','receipts'])mkdirSync(join(dir,d),{recursive:true});
  const order=(id:string,end:number)=>writeFileSync(join(dir,'orders',id+'.json'),JSON.stringify({id,from:'A',to:'B',start:end-1000,end}));
  order('old',now-30*day);order('recent',now-2*day);order('open',now+day);
  for(const f of ['old.from','old.to','recent.from','open.to','stray.from'])writeFileSync(join(dir,'receipts',f+'.json'),'{}');
  writeFileSync(join(dir,'orders','broken.json'),'not json');
  const r=scanFleetOrders(dir,now);
  expect(r.moves.map(m=>m.id)).toEqual(['old']);expect(r.moves[0]!.month).toBe('2026-10');
  expect(r.kept).toBe(3);expect(r.receiptsMoved).toBe(2);expect(r.orphanReceipts).toBe(3);
  expect(applyFleetMoves(dir,r.moves)).toBe(3);
  expect(readdirSync(join(dir,'orders')).sort()).toEqual(['broken.json','open.json','recent.json']);
  expect(readdirSync(join(dir,'archive','2026-10','receipts')).sort()).toEqual(['old.from.json','old.to.json']);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a read-back that misses a name deletes nothing, and a missing archive drive throws before any delete',()=>{
 const root=fixtureRoot(),archiveDir=join(root,'archive'),entries=scan(root,Date.now()),before=readdirSync(join(root,'.practice')).sort();
 try{
  const real=spawnSync;
  const lying=((cmd:string,args:string[],opts:any)=>args[0]==='-tzf'?{status:0,stdout:'recovery-permit-aaaaaa/\n',stderr:''}:real(cmd,args,opts)) as typeof spawnSync;
  expect(()=>archiveThenDelete(root,entries,archiveDir,'m',lying)).toThrow('archive misses');
  expect(readdirSync(join(root,'.practice')).sort()).toEqual(before);
  const failing=((cmd:string,args:string[],opts:any)=>args[0]==='-czf'?{status:2,stdout:'',stderr:'no space'}:real(cmd,args,opts)) as typeof spawnSync;
  expect(()=>archiveThenDelete(root,entries,archiveDir,'f',failing)).toThrow('archive failed');
  expect(readdirSync(join(root,'.practice')).sort()).toEqual(before);
  // The root check runs through an injected exists, so it does not depend on the system's drive letters.
  const seen:string[]=[];
  expect(()=>archiveThenDelete(root,entries,join(root,'no-such-drive','x'),'d',real,p=>{seen.push(p);return false;})).toThrow('archive parent is missing');
  expect(seen).toHaveLength(1);
  // A real path whose parent is a file, and a Windows-style path (its parent does not exist on Linux, and no drive Q: exists here).
  writeFileSync(join(root,'a-file'),'x');
  expect(()=>archiveThenDelete(root,entries,join(root,'a-file','x'),'p')).toThrow('archive parent is not a directory');
  expect(()=>archiveThenDelete(root,entries,join(root,'no-parent','deeper','x'),'q')).toThrow('archive parent is missing');
  expect(existsSync(join(root,'no-parent'))).toBe(false);
  expect(readdirSync(join(root,'.practice')).sort()).toEqual(before);
 }finally{rmSync(root,{recursive:true,force:true});}
});

function generatedRoot(now:number){
 const root=mkdtempSync(join(tmpdir(),'practice-generated-')),prac=join(root,'.practice'),day=86_400_000;
 const write=(name:string,age:number,fileAge=age)=>{
  const at=join(prac,name),file=join(at,'cases','f.log');
  mkdirSync(join(at,'cases'),{recursive:true});writeFileSync(file,'12345');writeFileSync(join(at,'report.json'),'{}');
  for(const [path,days] of [[file,fileAge],[join(at,'report.json'),age],[join(at,'cases'),age],[at,age]] as const)utimesSync(path,new Date(now-days*day),new Date(now-days*day));
 };
 mkdirSync(join(root,'fleet'),{recursive:true});writeFileSync(join(root,'fleet','owners.json'),JSON.stringify({accounts:['Kept One']}));
 // Seven proofs of one kind, all older than the rule: the newest five stay.
 for(let i=1;i<=7;i++)write(`deliveries/session-recovery-only-179000000000${i}${i>5?'-a1B2c3':''}`,40-i);
 write('route-runs/111111111',40);write('route-runs/222222222',40,3);write('route-runs/333333333',40);write('route-runs/444444444',40);write('route-runs/my notes',400);
 mkdirSync(join(prac,'status-archive'));
 for(const row of ['Kept One.json','flrcvx1.json']){writeFileSync(join(prac,'status-archive',row),'{}');utimesSync(join(prac,'status-archive',row),new Date(0),new Date(0));}
 return {root,prac,write};
}

test('old tool output goes by its newest write, and what somebody may still need stays',()=>{
 const now=Date.now(),{root,prac}=generatedRoot(now);
 try{
  mkdirSync(join(root,'elsewhere'));symlinkSync(join(root,'elsewhere'),join(prac,'route-runs','333333333','engine'),'junction');utimesSync(join(prac,'route-runs','333333333'),new Date(0),new Date(0));
  const scans=scanGenerated(root,now,new Set(['route-runs/444444444'])),of=(folder:string)=>scans.find(s=>s.folder===folder)!;
  expect(of('deliveries').go.map(e=>e.name)).toEqual(['deliveries/session-recovery-only-1790000000001','deliveries/session-recovery-only-1790000000002']);
  expect(of('deliveries').stay).toEqual({'newest of its kind':5});
  expect(of('route-runs').go).toEqual([{name:'route-runs/111111111',files:2,bytes:7}]);
  expect(of('route-runs').stay).toEqual({'recent':1,'holds a link':1,'named in a tracked file':1,'other name':1});
  expect(of('status-archive').go.map(e=>e.name)).toEqual(['status-archive/flrcvx1.json']);
  expect(of('status-archive').stay).toEqual({'fleet account':1});
  expect(of('coordinator/runs')).toMatchObject({go:[],stay:{}});
  // A folder that is a link itself belongs to another place.
  rmSync(join(prac,'status-archive'),{recursive:true});symlinkSync(join(root,'elsewhere'),join(prac,'status-archive'),'junction');writeFileSync(join(root,'elsewhere','x.json'),'{}');utimesSync(join(root,'elsewhere','x.json'),new Date(0),new Date(0));
  expect(scanGenerated(root,now,new Set()).find(s=>s.folder==='status-archive')).toMatchObject({go:[],stay:{}});
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('generated entries leave only for an archive that holds all their files, and an entry in use stays',()=>{
 const now=Date.now(),{root,prac}=generatedRoot(now),archiveDir=join(root,'archive');
 try{
  const go=()=>scanGenerated(root,now,new Set()).flatMap(s=>s.go).filter(e=>e.name.startsWith('route-runs/')),names=()=>readdirSync(join(prac,'route-runs')).sort();
  // A stand-in for tar that lists the files of the two test entries, less the ones that match `lost`.
  const tar=(lost:RegExp)=>((_cmd:string,args:string[],opts:{cwd:string})=>{
   const file=join(opts.cwd,args[1]!);
   if(args[0]==='-czf'){writeFileSync(file,'archive');return {status:0,stdout:'',stderr:''};}
   const lines=readFileSync(file.replace('.tar.gz','.list'),'utf8').trim().split('\n').flatMap(n=>[`${n}/`,`${n}/report.json`,`${n}/cases/`,`${n}/cases/f.log`]);
   return {status:0,stdout:lines.filter(l=>!lost.test(l)).join('\n')+'\n',stderr:''};
  }) as unknown as typeof spawnSync;
  const all=names(),none=/^$/;
  expect(archiveGenerated(root,go(),archiveDir,'a',undefined,tar(/111111111\/report/))).toMatchObject({entries:0,archives:0,errors:[expect.stringContaining('archive misses 1 entries, first route-runs/111111111')]});
  expect(names()).toEqual(all);expect(readdirSync(archiveDir)).toEqual([]);
  // The rename that proves an entry free fails: here a filled folder has its name, on Windows any open file in it does that.
  mkdirSync(join(prac,'route-runs','444444444.probe','x'),{recursive:true});
  expect(archiveGenerated(root,go(),archiveDir,'b',{bytes:1,entries:9},tar(none))).toMatchObject({entries:2,bytes:14,archives:2,inUse:1,errors:[]});
  expect(names()).toEqual(['222222222','444444444','444444444.probe','my notes']);
  // The real tar, for the names that it lists.
  rmSync(join(prac,'route-runs','444444444.probe'),{recursive:true});
  expect(archiveGenerated(root,go(),archiveDir,'c')).toMatchObject({entries:1,bytes:7,archives:1,inUse:0,errors:[]});
  expect(names()).toEqual(['222222222','my notes']);
  expect(readdirSync(archiveDir).filter(f=>f.endsWith('.tar.gz')).sort()).toEqual(['b-1','b-2','c-1'].map(n=>`practice-hygiene-${n}.tar.gz`));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('a tracked file keeps the entries that it names, and no answer of git means that nothing goes',()=>{
 const git=(status:number,stdout=''):GitRunner=>()=>({status,stdout,stderr:'fatal: not a git repository'});
 expect([...citedEntries('.',git(0,'.practice/deliveries/magic-order-1793350899339-Ejxpem\r\n.practice/hosted-bench/47486777492\n'))]).toEqual(['deliveries/magic-order-1793350899339-Ejxpem','hosted-bench/47486777492']);
 expect(citedEntries('.',git(1)).size).toBe(0);
 expect(()=>citedEntries('.',git(128))).toThrow('git grep failed: fatal: not a git repository');
});

test('fleetOrdersDir prefers .practice/live/fleet-data/fleet and falls back to legacy .practice/fleet-data/fleet',()=>{
 const root=mkdtempSync(join(tmpdir(),'fleet-orders-dir-'));
 try{
  expect(fleetOrdersDir(root)).toBe(join(root,'.practice','live','fleet-data','fleet'));
  mkdirSync(join(root,'.practice','fleet-data','fleet'),{recursive:true});
  expect(fleetOrdersDir(root)).toBe(join(root,'.practice','fleet-data','fleet'));
  mkdirSync(join(root,'.practice','live','fleet-data','fleet'),{recursive:true});
  expect(fleetOrdersDir(root)).toBe(join(root,'.practice','live','fleet-data','fleet'));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('scanPrunableWorktrees only flags clean detached/merged non-main non-current unlocked worktrees',()=>{
 const base=mkdtempSync(join(tmpdir(),'wt-prune-'));
 try{
  const wtMain=join(base,'main'),wtCurrent=join(base,'cur'),wtMerged=join(base,'merged'),wtDetached=join(base,'detached'),wtDirty=join(base,'dirty'),wtUnmerged=join(base,'unmerged'),wtLocked=join(base,'locked'),wtMissing=join(base,'missing');
  for(const d of [wtMain,wtCurrent,wtMerged,wtDetached,wtDirty,wtUnmerged,wtLocked])mkdirSync(d,{recursive:true});
  const porcelain=[
   `worktree ${wtMain}`,'HEAD 1111','branch refs/heads/master','',
   `worktree ${wtCurrent}`,'HEAD 2222','branch refs/heads/feat','',
   `worktree ${wtMerged}`,'HEAD 3333','branch refs/heads/done','',
   `worktree ${wtDetached}`,'HEAD 4444','detached','',
   `worktree ${wtDirty}`,'HEAD 5555','detached','',
   `worktree ${wtUnmerged}`,'HEAD 6666','branch refs/heads/wip','',
   `worktree ${wtLocked}`,'HEAD 7777','detached','locked','',
   `worktree ${wtMissing}`,'HEAD 8888','detached','prunable gitdir file points to non-existent location','',
  ].join('\n');
  expect(parseWorktreeList(porcelain)).toHaveLength(8);
  const removedPaths:string[]=[];let pruned=false;
  const git:GitRunner=(args)=>{
   if(args[2]==='worktree'&&args[3]==='list')return {status:0,stdout:porcelain,stderr:''};
   if(args[2]==='status')return {status:0,stdout:args[1]===wtDirty?' M x.ts\n':'',stderr:''};
   if(args[2]==='merge-base')return {status:args[4]==='6666'?1:0,stdout:'',stderr:''};
   if(args[2]==='worktree'&&args[3]==='remove'){removedPaths.push(args[4]!);return {status:0,stdout:'',stderr:''};}
   if(args[2]==='worktree'&&args[3]==='prune'){pruned=true;return {status:0,stdout:'',stderr:''};}
   return {status:1,stdout:'',stderr:'unexpected'};
  };
  const decisions=scanPrunableWorktrees(wtCurrent,git);
  expect(decisions.map(d=>[d.path,d.action,d.reason])).toEqual([
   [wtMain,'keep','main'],
   [wtCurrent,'keep','current'],
   [wtMerged,'remove','merged'],
   [wtDetached,'remove','detached-merged'],
   [wtDirty,'keep','dirty'],
   [wtUnmerged,'keep','unmerged'],
   [wtLocked,'keep','locked'],
   [wtMissing,'prune-missing','missing-dir'],
  ]);
  const res=applyWorktreePrune(wtCurrent,decisions,git);
  expect(res).toEqual({removed:2,prunedMissing:true,errors:[]});
  expect(removedPaths).toEqual([wtMerged,wtDetached]);
  expect(pruned).toBe(true);
 }finally{rmSync(base,{recursive:true,force:true});}
});
