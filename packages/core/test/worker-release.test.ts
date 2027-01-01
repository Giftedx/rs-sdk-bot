import {test,expect} from 'bun:test';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync,statSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {linkParses,sourceScans,forgetSourceScans,workerSourceRoots,workerSourceRevision,runtimeTrees,releaseFiles,releaseEntries,workerEntries,capabilityRevision,launchRevision,cachedLaunchRevision,cachedReleaseFor,assertWorkerRelease,assertCompatibleWorkers,assertLiveWorkerRelease,assertLiveWorkerReleaseAsync,loginBlockers,isWorkerReleaseHold,standingPeer,crashResidue,LOST_SESSION_DROP_MS,PEER_STALE_MS,forgetReleaseMemory} from '../src/worker-release';
test('the actual runtime source tree keeps controller tooling outside its import boundary',()=>{
 expect(()=>workerSourceRevision(resolve(import.meta.dir,'../../..'))).not.toThrow();
});

test('a new process answers the release from the disk cache until a release file changes',()=>{
 const root=fixture();
 try{
  const first=cachedReleaseFor(['scripts/worker.ts'],root);
  expect(first).toBe(capabilityRevision(['scripts/worker.ts'],root));
  forgetReleaseMemory();
  expect(cachedReleaseFor(['scripts/worker.ts'],root)).toBe(first);
  // An edit changes the file's stamp: the disk record no longer answers.
  writeFileSync(join(root,'packages/core/src/shared.ts'),'export const shared=2;\n');
  forgetReleaseMemory();
  const second=cachedReleaseFor(['scripts/worker.ts'],root);
  expect(second).not.toBe(first);
  expect(second).toBe(capabilityRevision(['scripts/worker.ts'],root));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the pathfinder package, JavaScript and wasm invalidate proof and cached admission pins',()=>{
 const root=fixture(),entry=['scripts/worker.ts'],pathfinder='vendor/rs-sdk/server/vendor/rsmod-pathfinder';
 try{
  const files=[pathfinder+'/package.json',pathfinder+'/rsmod-pathfinder.js',pathfinder+'/rsmod_bg.wasm'];
  for(const file of files)expect(releaseFiles(entry,root)).toContain(file);
  for(const file of files){
   const original=readFileSync(join(root,file)),pin=capabilityRevision(entry,root),proof=workerSourceRevision(root);
   expect(cachedReleaseFor(entry,root)).toBe(pin);
   // A blank line keeps the program of a code file (release-digest.ts), so the JavaScript file gets a statement.
   writeFileSync(join(root,file),Buffer.concat([original,Buffer.from(file.endsWith('.js')?'\nexport const changed=1;':'\n')]));
   const changed=capabilityRevision(entry,root);
   expect(changed).not.toBe(pin);
   expect(workerSourceRevision(root)).not.toBe(proof);
   expect(cachedReleaseFor(entry,root)).toBe(changed);
   expect(()=>assertWorkerRelease({WORKER_ENTRY:entry[0],WORKER_RELEASE:pin},root)).toThrow('source changed');
   writeFileSync(join(root,file),original);
   expect(cachedReleaseFor(entry,root)).toBe(pin);
   // Keep the old disk record, then change the file after dropping the process's memory cache.
   forgetReleaseMemory();
   // A blank line keeps the program of a code file (release-digest.ts), so the JavaScript file gets a statement.
   writeFileSync(join(root,file),Buffer.concat([original,Buffer.from(file.endsWith('.js')?'\nexport const changed=1;':'\n')]));
   expect(cachedReleaseFor(entry,root)).toBe(changed);
   expect(()=>assertWorkerRelease({WORKER_ENTRY:entry[0],WORKER_RELEASE:pin},root)).toThrow('source changed');
   writeFileSync(join(root,file),original);
  }
 }finally{forgetReleaseMemory();rmSync(root,{recursive:true,force:true});}
});

test('cached admission keeps entry closures separate and rejects changed bytes, new imports and removed files',()=>{
 const root=fixture(),entry=['scripts/worker.ts'];
 try{
  mkdirSync(join(root,'vendor/rs-sdk/sdk/empty/nested'),{recursive:true});
  mkdirSync(join(root,'knowledge/empty/nested'),{recursive:true});
  mkdirSync(join(root,'knowledge/optional'),{recursive:true});
  writeFileSync(join(root,'scripts/worker.ts'),readFileSync(join(root,'scripts/worker.ts'),'utf8')+"export const folder='knowledge/empty';\nexport const optional='knowledge/optional/new.json';\n");
  const pin=capabilityRevision(entry,root),env={WORKER_ENTRY:entry[0],WORKER_RELEASE:pin};
  for(let i=0;i<17;i++)expect(cachedReleaseFor(entry,root)).toBe(pin);
  expect(cachedReleaseFor(['scripts/other.ts'],root)).toBe(capabilityRevision(['scripts/other.ts'],root));
  const file=join(root,'packages/core/src/shared.ts'),stamp=statSync(file);
  writeFileSync(file,'export const shared=2;\n');utimesSync(file,stamp.atime,stamp.mtime);
  expect(cachedReleaseFor(entry,root)).toBe(capabilityRevision(entry,root));
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('release source changed');
  writeFileSync(join(root,'knowledge/optional/new.json'),'[]');
  expect(cachedReleaseFor(entry,root)).toBe(capabilityRevision(entry,root));
  writeFileSync(join(root,'knowledge/empty/nested/added.json'),'[]');
  expect(cachedReleaseFor(entry,root)).toBe(capabilityRevision(entry,root));
  writeFileSync(join(root,'scripts/worker.ts'),"export * from './new-helper';\n");
  writeFileSync(join(root,'scripts/new-helper.ts'),'export const value=1;');
  expect(cachedReleaseFor(entry,root)).toBe(capabilityRevision(entry,root));
  writeFileSync(join(root,'vendor/rs-sdk/sdk/added.ts'),'export {};');
  expect(cachedReleaseFor(entry,root)).toBe(capabilityRevision(entry,root));
  writeFileSync(join(root,'vendor/rs-sdk/sdk/empty/nested/new.ts'),'export {};');
  expect(cachedReleaseFor(entry,root)).toBe(capabilityRevision(entry,root));
  rmSync(join(root,'scripts/worker.ts'));
  expect(()=>cachedReleaseFor(entry,root)).toThrow('entry missing');
 }finally{rmSync(root,{recursive:true,force:true});}
});

// A small repository: one worker with a helper and a knowledge read, an unrelated script and data file, the launch
// entries and the runtime trees.
function fixture():string{
 const root=mkdtempSync(join(tmpdir(),'worker-release-'));
 for(const dir of [...runtimeTrees,'vendor/rs-sdk/server/vendor/rsmod-pathfinder','.practice/status','.practice/live/status','research','knowledge','scripts','packages/core/src','packages/practice/src','packages/dashboard'])mkdirSync(join(root,dir),{recursive:true});
 const files:Record<string,string>={'package.json':'{}','bun.lock':'','tsconfig.json':'{}','vendor/rs-sdk/sdk/helper.ts':'export {};','vendor/rs-sdk/server/webclient/src/client.ts':'export {};',
  'vendor/rs-sdk/sdk/pathfinding.ts':"import * as rsmod from '../server/vendor/rsmod-pathfinder';",
  'vendor/rs-sdk/server/vendor/rsmod-pathfinder/package.json':'{"main":"rsmod-pathfinder.js"}',
  'vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js':"require('node:fs').readFileSync(require('node:path').join(__dirname,'rsmod_bg.wasm'));",
  'vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod_bg.wasm':'wasm fixture',
  'scripts/worker.ts':"import {shared} from '../packages/core/src/shared';\nimport {join} from 'node:path';\nexport const npcs=join(import.meta.dir,'..','knowledge','npcs.json');\n",
  'packages/core/src/shared.ts':'export const shared=1;\n','scripts/other.ts':'export const other=1;\n','knowledge/npcs.json':'[]','knowledge/quests.json':'[]',
  'packages/dashboard/server.ts':'export {};','scripts/swarm.ts':'export {};','packages/core/src/session-recovery.ts':'export {};',
  'packages/practice/src/supervise.ts':'export {};','packages/practice/src/supervise-host.ts':"export const host='packages/core/src/host.ts';",'packages/core/src/host.ts':'export {};'};
 for(const [f,text] of Object.entries(files))writeFileSync(join(root,f),text);
 return root;
}

test('a status file of null bytes (a power cut) names no peer once the lost-session window ends; a broken one refuses',()=>{
 const root=fixture();
 try{
  const pin=capabilityRevision(['scripts/worker.ts'],root),env={WORKER_RELEASE:pin,WORKER_ENTRY:'scripts/worker.ts'};
  const cut=join(root,'.practice/status/Cut.json'),empty=join(root,'.practice/status/Empty.json');
  writeFileSync(cut,new Uint8Array(9677));writeFileSync(empty,'');
  // Inside the window the writer's server session may still be open: unknown evidence.
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('unreadable status evidence');
  const old=(Date.now()-LOST_SESSION_DROP_MS-60_000)/1000;
  utimesSync(cut,old,old);utimesSync(empty,old,old);
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).not.toThrow();
  writeFileSync(join(root,'.practice/status/Torn.json'),'{"name":"Torn","at":');
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('unreadable status evidence');
  const now=1_000_000_000;
  const boot=now-2*LOST_SESSION_DROP_MS;
  expect(crashResidue(new Uint8Array(3),now-LOST_SESSION_DROP_MS,now,boot)).toBe(true);
  expect(crashResidue(new Uint8Array(3),now-LOST_SESSION_DROP_MS+1,now,boot)).toBe(false);
  expect(crashResidue(new Uint8Array([0,123,0]),0,now,boot)).toBe(false);
  // The writer of a file from before the start of this PC ended with it: no wait.
  expect(crashResidue(new Uint8Array(3),now-60_000,now,now-30_000)).toBe(true);
  expect(crashResidue(new Uint8Array(3),now-31_000,now,now-30_000)).toBe(false);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('release pin covers its closure; notes, receipts and edits elsewhere do not change it',()=>{
 const root=fixture();
 try{
  const pin=capabilityRevision(['scripts/worker.ts'],root),env={WORKER_RELEASE:pin,WORKER_ENTRY:'scripts/worker.ts'};
  expect(assertWorkerRelease(env,root)).toBe(pin);
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).not.toThrow();
  mkdirSync(join(root,'.practice/live'),{recursive:true});writeFileSync(join(root,'.practice/live/build-lock.json'),'{}');
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('build in progress');
  expect(()=>assertLiveWorkerRelease('localhost:8888',{},root)).not.toThrow();
  rmSync(join(root,'.practice/live/build-lock.json'));
  // A standing peer on another release does not hold a live start; a managed run peer on another release does.
  writeFileSync(join(root,'swarm.json'),JSON.stringify({jobs:[{account:'Fish',script:'scripts/x.ts',standing:true,enabled:true}]}));
  writeFileSync(join(root,'.practice/status/legacy.json'),JSON.stringify({name:'Fish',server:'rs-sdk-demo.fly.dev',at:Date.now(),result:'',workRevision:'b'.repeat(64)}));
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).not.toThrow();
  writeFileSync(join(root,'.practice/status/legacy.json'),JSON.stringify({name:'Manual',server:'rs-sdk-demo.fly.dev',at:Date.now(),result:'',workRevision:'b'.repeat(64)}));
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('coordinated rollout');
  writeFileSync(join(root,'.practice/status/legacy.json'),JSON.stringify({name:'Fish',server:'rs-sdk-demo.fly.dev',at:Date.now(),result:'',coordinatorRunId:'task-legacy'}));
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('coordinated rollout');
  rmSync(join(root,'.practice/status/legacy.json'));
  expect(()=>assertWorkerRelease({},root)).toThrow('pin missing');
  // Edits outside the closure: another script, unread data, the dashboard, notes, receipts.
  for(const f of ['research/notes.md','scripts/other.ts','knowledge/quests.json','packages/dashboard/server.ts','scripts/new.ts'])writeFileSync(join(root,f),'edit');
  writeFileSync(join(root,'.practice/status/bot.json'),'{}');
  expect(capabilityRevision(['scripts/worker.ts'],root)).toBe(pin);
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).not.toThrow();
  // Edits inside: the entry, its helper, the data file it reads, a launcher and what it names, a runtime tree.
  for(const f of ['scripts/worker.ts','packages/core/src/shared.ts','knowledge/npcs.json','packages/practice/src/supervise.ts','packages/core/src/host.ts','vendor/rs-sdk/sdk/helper.ts']){
   const before=readFileSync(join(root,f),'utf8');
   writeFileSync(join(root,f),before+(f.endsWith('.json')?'\n ':'\nexport const changed=1;'));expect(()=>assertWorkerRelease(env,root)).toThrow('source changed');
   // A comment, a blank line and CRLF line endings keep the program, so they keep the pin.
   if(!f.endsWith('.json')){writeFileSync(join(root,f),('// note\n'+before+'\n\n/* note */\n').replaceAll('\n','\r\n'));expect(assertWorkerRelease(env,root)).toBe(pin);}
   writeFileSync(join(root,f),before);expect(assertWorkerRelease(env,root)).toBe(pin);
  }
  writeFileSync(join(root,'vendor/rs-sdk/sdk/added.ts'),'export {};');expect(()=>assertWorkerRelease(env,root)).toThrow('source changed');
  rmSync(join(root,'vendor/rs-sdk/sdk/added.ts'));
  rmSync(join(root,'packages/core/src/shared.ts'));expect(()=>assertWorkerRelease(env,root)).toThrow('release import unresolved');
  expect(()=>assertLiveWorkerRelease('localhost:8888',{},root)).not.toThrow();
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('an import added to the closure changes the release, and then the imported file does too',()=>{
 const root=fixture();
 try{
  const pin=capabilityRevision(['scripts/worker.ts'],root);
  writeFileSync(join(root,'scripts/other.ts'),'export const other=2;\n');
  expect(capabilityRevision(['scripts/worker.ts'],root)).toBe(pin);
  writeFileSync(join(root,'scripts/worker.ts'),readFileSync(join(root,'scripts/worker.ts'),'utf8')+"export * from './other.js';\n");
  const added=capabilityRevision(['scripts/worker.ts'],root);
  expect(added).not.toBe(pin);
  expect(releaseFiles(['scripts/worker.ts'],root)).toContain('scripts/other.ts');
  writeFileSync(join(root,'scripts/other.ts'),'export const other=3;\n');
  expect(capabilityRevision(['scripts/worker.ts'],root)).not.toBe(added);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('data reads count by literal path, by joined literals and by folder; unresolved or workspace imports stop the release',()=>{
 const root=fixture();
 try{
  mkdirSync(join(root,'scripts/generated'),{recursive:true});writeFileSync(join(root,'scripts/generated/quest-a.ts'),"import '../../packages/core/src/shared';");
  writeFileSync(join(root,'scripts/reader.ts'),["const a=new URL('../knowledge/quests.json',import.meta.url);","const dir=resolve(import.meta.dir,'generated');",
   "const one='.';const word='no-such-thing';"].join('\n'));
  const files=releaseFiles(['scripts/reader.ts'],root);
  for(const f of ['knowledge/quests.json','scripts/generated/quest-a.ts','packages/core/src/shared.ts'])expect(files).toContain(f);
  expect(files).not.toContain('knowledge/npcs.json');
  expect(files).not.toContain('scripts/other.ts');
  // join(root,'knowledge','npcs.json') names one file, not the whole folder.
  expect(releaseFiles(['scripts/worker.ts'],root)).not.toContain('knowledge/quests.json');
  writeFileSync(join(root,'scripts/reader.ts'),"import {join} from 'node:path';export const read=(name:string)=>join(import.meta.dir,'..','knowledge',name);");
  expect(releaseFiles(['scripts/reader.ts'],root)).toEqual(expect.arrayContaining(['knowledge/npcs.json','knowledge/quests.json']));
  writeFileSync(join(root,'scripts/reader.ts'),"import './missing';");
  expect(()=>releaseFiles(['scripts/reader.ts'],root)).toThrow('release import unresolved: scripts/reader.ts -> ./missing');
  writeFileSync(join(root,'scripts/reader.ts'),"import '@rsbot/core';");
  expect(()=>releaseFiles(['scripts/reader.ts'],root)).toThrow('workspace import unsupported');
  expect(()=>capabilityRevision(['scripts/absent.ts'],root)).toThrow('release entry missing');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('an import query or hash names the file; an absent untracked vendor clone is outside the release, a present one is in it',()=>{
 const root=fixture(),entry=['scripts/reader.ts'];
 try{
  writeFileSync(join(root,'scripts/reader.ts'),"import url from '../knowledge/quests.json?url';\nimport npcs from '../knowledge/npcs.json#list';\nimport {view} from '../vendor/rs-world/src/view';\n");
  const absent=releaseFiles(entry,root);
  expect(absent).toEqual(expect.arrayContaining(['knowledge/quests.json','knowledge/npcs.json']));
  expect(absent.some(f=>f.startsWith('vendor/rs-world'))).toBe(false);
  const pin=cachedReleaseFor(entry,root);
  // The clone appears: its files join the release, and the cached release sees the new vendor folder.
  mkdirSync(join(root,'vendor/rs-world/src'),{recursive:true});writeFileSync(join(root,'vendor/rs-world/src/view.ts'),'export const view=1;\n');
  expect(releaseFiles(entry,root)).toContain('vendor/rs-world/src/view.ts');
  expect(cachedReleaseFor(entry,root)).not.toBe(pin);
  // A present clone without the file, or a missing file in the tracked rs-sdk vendor folder, still stops the release.
  rmSync(join(root,'vendor/rs-world/src/view.ts'));
  expect(()=>releaseFiles(entry,root)).toThrow('release import unresolved: scripts/reader.ts -> ../vendor/rs-world/src/view');
  writeFileSync(join(root,'scripts/reader.ts'),"import '../vendor/rs-sdk/sdk/missing';\n");
  expect(()=>releaseFiles(entry,root)).toThrow('release import unresolved: scripts/reader.ts -> ../vendor/rs-sdk/sdk/missing');
 }finally{forgetReleaseMemory();rmSync(root,{recursive:true,force:true});}
});

test('a chain job covers its step scripts; a process with no entry checks the launch release',()=>{
 const root=fixture();
 try{
  expect(workerEntries('scripts/worker.ts',['scripts/other.ts 300 lobster','KEY=1','scripts/absent.ts'],root)).toEqual(['scripts/worker.ts','scripts/other.ts']);
  const chain=capabilityRevision(workerEntries('scripts/worker.ts',['scripts/other.ts 300'],root),root);
  const launch=launchRevision(root),env={WORKER_RELEASE:launch};
  expect(assertWorkerRelease(env,root)).toBe(launch);
  writeFileSync(join(root,'scripts/worker.ts'),'export const changed=1;');
  expect(assertWorkerRelease(env,root)).toBe(launch);
  writeFileSync(join(root,'scripts/other.ts'),'export const other=9;');
  expect(capabilityRevision(['scripts/worker.ts','scripts/other.ts'],root)).not.toBe(chain);
  writeFileSync(join(root,'scripts/swarm.ts'),'export const swarm=1;');
  expect(()=>assertWorkerRelease(env,root)).toThrow('source changed');
  expect(releaseEntries('scripts/a.ts,scripts/b.ts')).toEqual(['scripts/a.ts','scripts/b.ts']);expect(releaseEntries('')).toEqual([]);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('a peer on a stale release of its own entries holds a live start; a peer current for its entries does not',()=>{
 const root=fixture();
 try{
  const pin=capabilityRevision(['scripts/worker.ts'],root),env={WORKER_RELEASE:pin,WORKER_ENTRY:'scripts/worker.ts'};
  const peer=(workRevision:string,workEntry='scripts/other.ts')=>writeFileSync(join(root,'.practice/status/peer.json'),
   JSON.stringify({name:'Peer',server:'rs-sdk-demo.fly.dev',at:Date.now(),result:'',coordinatorRunId:'task-peer',workRevision,workEntry}));
  peer(capabilityRevision(['scripts/other.ts'],root));
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).not.toThrow();
  writeFileSync(join(root,'scripts/other.ts'),'export const other=2;\n');
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('coordinated rollout');
  peer(capabilityRevision(['scripts/other.ts'],root));
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).not.toThrow();
  peer(capabilityRevision(['scripts/other.ts'],root),'scripts/gone.ts');
  expect(()=>assertLiveWorkerRelease('rs-sdk-demo.fly.dev',env,root)).toThrow('coordinated rollout');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('live cohort refuses a fresh peer on another release unless a standing job names it; matching or completed sessions pass',()=>{
 const pin='a'.repeat(64),other='b'.repeat(64),base={name:'Fish',server:'rs-sdk-demo.fly.dev',at:100,result:'',coordinatorRunId:'task-1'};
 const standing=(row:any)=>standingPeer(row,new Set(['fish']));
 for(const workRevision of [undefined,other])expect(()=>assertCompatibleWorkers(pin,base.server,[{...base,workRevision}],101,()=>false,standing)).toThrow('coordinated rollout');
 // A named standing worker carries the release it started on; it never holds a coordinator run back.
 for(const row of [{...base,workRevision:pin},{...base,result:'ok'},{...base,server:'localhost:8888'},{...base,coordinatorRunId:null,workRevision:other}])
  expect(()=>assertCompatibleWorkers(pin,base.server,[row],101,()=>false,standing)).not.toThrow();
 // An unnamed peer, a peer without a revision, or a coordinator peer on another release still refuses.
 for(const row of [{...base,name:'Manual',coordinatorRunId:null,workRevision:other},{...base,coordinatorRunId:null,workRevision:undefined},{...base,coordinatorRunId:'task-2',workRevision:other}])
  expect(()=>assertCompatibleWorkers(pin,base.server,[row],101,()=>false,standing)).toThrow('coordinated rollout');
 // A stale heartbeat still refuses, standing or not.
 expect(()=>assertCompatibleWorkers(pin,base.server,[{...base,coordinatorRunId:null,workRevision:pin,at:60}],100001,()=>false,standing)).toThrow('peer state unknown');
 // A peer is compared with its own current release when one is given.
 expect(()=>assertCompatibleWorkers(pin,base.server,[{...base,workRevision:other}],101,()=>false,standing,()=>other)).not.toThrow();
});

test('an Ironman run session on another release holds no live start; its partner, a run peer and other jobs still do',async()=>{
 const root=fixture(),server='rs-sdk-demo.fly.dev';
 try{
  const pin=capabilityRevision(['scripts/worker.ts'],root),env={WORKER_RELEASE:pin,WORKER_ENTRY:'scripts/worker.ts'};
  const runner='scripts/ironman-live-run/live-runner.ts';
  const swarm=(jobs:object[])=>{writeFileSync(join(root,'swarm.json'),JSON.stringify({jobs}));forgetReleaseMemory();};
  // An Ironman stage runs the launch release with no WORKER_ENTRY (live-runner.ts liveStageEnv); a merge moved it.
  const peer=(name:string,extra:object={})=>writeFileSync(join(root,'.practice/live/status/peer.json'),
   JSON.stringify({name,server,at:Date.now(),result:'',workRevision:'b'.repeat(64),workEntry:null,coordinatorRunId:null,...extra}));
  const holds=async()=>{
   let sync=false,async_=false;
   try{assertLiveWorkerRelease(server,env,root);}catch(e){expect(String(e)).toContain('coordinated rollout');sync=true;}
   try{await assertLiveWorkerReleaseAsync(server,env,root);}catch(e){expect(String(e)).toContain('coordinated rollout');async_=true;}
   expect(async_).toBe(sync);
   return sync;
  };
  // With no Ironman runner job the peer is an ordinary unmanaged session: the live fault this exemption removes.
  swarm([]);peer('IronKilt');
  expect(await holds()).toBe(true);
  swarm([
   {account:'IronKilt',script:runner,enabled:true,args:['--account','IronKilt','--alt','Mightyrod']},
   {account:'HaggisIron',script:runner.replaceAll('/','\\'),enabled:false},
   {account:'Fisher',script:'scripts/x.ts',enabled:true,args:['--account','Fisher']},
  ]);
  // Each Ironman run, on or off, passes the other run's login.
  for(const name of ['IronKilt','ironkilt','HaggisIron']){peer(name);expect(await holds()).toBe(false);}
  // The partner account, a run with a run id, a peer with no revision and a non-Ironman job still hold.
  for(const [name,extra] of [['Mightyrod',{}],['IronKilt',{coordinatorRunId:'task-1'}],['IronKilt',{workRevision:undefined}],['Fisher',{}]] as const){
   peer(name,extra);expect(await holds()).toBe(true);
  }
 }finally{rmSync(root,{recursive:true,force:true});forgetReleaseMemory();}
});

test('a silent Ironman run holds no login of another run; each other silent or undated peer still does',async()=>{
 const root=fixture(),server='rs-sdk-demo.fly.dev',runner='scripts/ironman-live-run/live-runner.ts',silent=()=>Date.now()-60_000;
 try{
  const env={WORKER_RELEASE:capabilityRevision(['scripts/worker.ts'],root),WORKER_ENTRY:'scripts/worker.ts'};
  writeFileSync(join(root,'swarm.json'),JSON.stringify({jobs:[
   {account:'HaggisLuck',script:runner,enabled:true,args:['--account','HaggisLuck','--alt','Mightyrod']},
   {account:'Fish',script:'scripts/x.ts',standing:true},
  ]}));forgetReleaseMemory();
  const peer=(name:string,extra:object={})=>writeFileSync(join(root,'.practice/live/status/peer.json'),
   JSON.stringify({name,server,at:silent(),result:'',workRevision:'b'.repeat(64),workEntry:null,coordinatorRunId:null,...extra}));
  const held=async()=>{
   let sync='',async_='';
   try{assertLiveWorkerRelease(server,env,root);}catch(e){sync=String(e);}
   try{await assertLiveWorkerReleaseAsync(server,env,root);}catch(e){async_=String(e);}
   const unknown=/peer state unknown/.test(sync);
   expect(/peer state unknown/.test(async_)).toBe(unknown);expect(loginBlockers(server,root).length>0).toBe(unknown);
   return unknown;
  };
  // A lost line of this PC makes each run silent at once; they must not hold each other out of their fights.
  peer('HaggisLuck');expect(await held()).toBe(false);
  for(const [name,extra] of [['Mightyrod',{}],['Fish',{}],['HaggisLuck',{coordinatorRunId:'task-1'}],['HaggisLuck',{workRevision:undefined}],
   ['HaggisLuck',{at:0}],['HaggisLuck',{at:undefined}],['HaggisLuck',{at:Date.now()+600_000}]] as const){
   peer(name,extra);expect(await held()).toBe(true);
  }
 }finally{rmSync(root,{recursive:true,force:true});forgetReleaseMemory();}
});

test('missing, future or stale heartbeats cannot prove an unfinished peer has left',()=>{
 const pin='a'.repeat(64);
 for(const at of [undefined,NaN,0,31002,1001,1])expect(()=>assertCompatibleWorkers(pin,'live',[{server:'live',at,result:'',workRevision:pin}],31001)).toThrow('peer state unknown');
 expect(()=>assertCompatibleWorkers(pin,'live',[{server:'live',at:1,result:'ok',workRevision:pin}],31001)).not.toThrow();
});

test('dashboard edits do not change the whole-tree proof revision',()=>{
 const root=mkdtempSync(join(tmpdir(),'worker-release-'));
 try{
  for(const dir of [...workerSourceRoots,'packages/dashboard'])mkdirSync(join(root,dir),{recursive:true});
  for(const f of ['package.json','bun.lock','tsconfig.json','scripts/worker.ts'])writeFileSync(join(root,f),'original');
  const pin=workerSourceRevision(root);
  writeFileSync(join(root,'packages/dashboard/server.ts'),'dashboard edit');
  expect(workerSourceRevision(root)).toBe(pin);
  writeFileSync(join(root,'scripts/worker.ts'),"import '../packages/dashboard/server';");
  expect(()=>workerSourceRevision(root)).toThrow('runtime imports non-runtime');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('a standing owner job logs in on changed source; an ordinary live worker still needs the pin', async () => {
    const { assertLiveWorkerRelease } = await import('../src/worker-release');
    expect(() => assertLiveWorkerRelease('rs-sdk-demo.fly.dev', { STANDING: '1' })).not.toThrow();
    expect(() => assertLiveWorkerRelease('rs-sdk-demo.fly.dev', {})).toThrow('release pin missing');
});

test('an empty-result live row is closed only when its own producer lifecycle shows the account offline',async()=>{
 const {closedSessionRow,LOST_SESSION_DROP_MS}=await import('../src/worker-release');
 const {beginSessionAttempt}=await import('../src/session-lifecycle');
 const root=mkdtempSync(join(tmpdir(),'release-rows-')),server='rs-sdk-demo.fly.dev',pin='a'.repeat(64);
 const owner=(pid:number)=>({pid,coordinatorRunId:null,workerRelease:null,script:'test',role:null,participants:null});
 try{
  // The creation time of an attempt is at least the floor that every test file of the process shares (session-lifecycle.ts
  // createdAt = max(now(), floor)), and an earlier file can have set it ahead of the clock. Every fixture gets one time,
  // taken from the real clock and that floor, so the ages below do not depend on how long the fixtures took to write.
  const floor=Number(beginSessionAttempt({account:'Probe',server},{root,now:()=>0}).attemptId.slice(0,13)),base=Math.max(Date.now(),floor);
  const start=(account:string,pid:number)=>{const a=beginSessionAttempt({account,server},{root,owner:owner(pid),now:()=>base});a.record('connected');a.record('ready');return a;};
  const done=start('Done',11);done.record('ended','logged-out');
  const later=start('Later',12);const newer=start('Later',13);newer.record('ended','logged-out');
  const dead=start('Dead',14),live=start('Live',15),fresh=start('Fresh',16),gone=start('Gone',17);start('Gone',18);
  // The live deadlock: a worker killed mid-session (attempt 19, pid dead) and a later login the gate refused (attempt
  // 20, pid dead, held): nothing alive owns the account. A held later attempt whose owner runs (pid 15) still holds.
  const killed=start('Killed',19);start('Killed',20);
  const retried=start('Retried',21);start('Retried',15);
  // The fixtures' receipts are written now; the gate judges them LOST_SESSION_DROP_MS later, when their drop has passed.
  const now=base+LOST_SESSION_DROP_MS,old=base,row=(a:{account:string;attemptId:string},at=old)=>({name:a.account,server,result:'',at,workRevision:pin,sessionAttemptId:a.attemptId});
  const alive=(pid:number)=>pid===15,closed=(r:any)=>closedSessionRow(r,server,{root},alive,now);
  expect(closed(row(done))).toBe(true);        // its own attempt confirmed logout
  expect(closed(row(later))).toBe(true);       // a newer attempt confirmed logout
  expect(closed(row(dead))).toBe(true);        // owner gone and past the server's lost-session drop
  expect(closed(row(live))).toBe(false);       // owner alive
  expect(closed(row(fresh,now-LOST_SESSION_DROP_MS+1))).toBe(false); // owner gone, inside the drop window
  expect(closed(row(gone))).toBe(true);        // a newer held attempt with a gone owner, past the drop
  expect(closed(row(gone,now-LOST_SESSION_DROP_MS+1))).toBe(false); // inside the drop window
  expect(closed(row(killed))).toBe(true);      // killed worker, refused retry, both owners gone
  expect(closed(row(retried))).toBe(false);    // the retry's owner still runs
  // The retry's receipt is younger than the drop: its session may still stand on the server.
  expect(closedSessionRow(row(killed),server,{root},alive,now-1)).toBe(false);
  expect(()=>assertCompatibleWorkers(pin,server,[row(killed)],now,closed)).not.toThrow();
  expect(()=>assertCompatibleWorkers(pin,server,[row(retried)],now,closed)).toThrow('peer state unknown');
  expect(closed({...row(dead),sessionAttemptId:undefined})).toBe(false);
  expect(closed({...row(done),name:'Nobody'})).toBe(false);
  expect(()=>assertCompatibleWorkers(pin,server,[row(done),row(dead)],now,closed)).not.toThrow();
  expect(()=>assertCompatibleWorkers(pin,server,[row(done),row(live)],now,closed)).toThrow('peer state unknown');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('a reused PID does not hold an expired peer row; matching or unknown owners still hold',async()=>{
 const {closedSessionRow,LOST_SESSION_DROP_MS}=await import('../src/worker-release');
 const {beginSessionAttempt}=await import('../src/session-lifecycle');
 const root=mkdtempSync(join(tmpdir(),'release-reused-pid-')),server='rs-sdk-demo.fly.dev',pin='a'.repeat(64);
 try{
  const attempt=beginSessionAttempt({account:'Peer',server},{root,owner:{pid:35376,coordinatorRunId:null,workerRelease:null,script:'scripts/goldfarm.ts',role:null,participants:null}});
  attempt.record('ready');attempt.record('ended','connection-lost');
  const now=Date.now(),row={name:'Peer',server,result:'',at:now-LOST_SESSION_DROP_MS,workRevision:pin,sessionAttemptId:attempt.attemptId};
  const closed=(line:string|null)=>(r:any)=>closedSessionRow(r,server,{root,commandLine:()=>line},()=>true,now);
  expect(closed('python worker.py')(row)).toBe(true);
  expect(()=>assertCompatibleWorkers(pin,server,[row],now,closed('python worker.py'))).not.toThrow();
  for(const line of ['bun scripts/goldfarm.ts Peer',null,'']){
   expect(closed(line)(row)).toBe(false);
   expect(()=>assertCompatibleWorkers(pin,server,[row],now,closed(line))).toThrow('peer state unknown');
  }
  expect(closed('python worker.py')({...row,at:row.at+1})).toBe(false);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('a reused PID whose command line reads as empty does not hold the row once its start time is after the attempt',async()=>{
 const {closedSessionRow,LOST_SESSION_DROP_MS}=await import('../src/worker-release');
 const {beginSessionAttempt,listAttempts}=await import('../src/session-lifecycle');
 const root=mkdtempSync(join(tmpdir(),'release-svchost-pid-')),server='rs-sdk-demo.fly.dev',pin='a'.repeat(64);
 try{
  // A worker killed after ready leaves its attempt held; a later system process with an empty command line holds its id.
  const attempt=beginSessionAttempt({account:'Knight',server},{root,owner:{pid:10696,coordinatorRunId:null,workerRelease:null,script:'scripts/aio-logistics.ts',role:null,participants:null}});
  attempt.record('connecting');attempt.record('connected');attempt.record('ready');
  const createdAt=listAttempts('Knight',server,{root}).find(a=>a.attemptId===attempt.attemptId)!.receipt!.createdAt;
  const now=Date.now()+LOST_SESSION_DROP_MS,row={name:'Knight',server,result:'',at:now-LOST_SESSION_DROP_MS-100_000,workRevision:pin,sessionAttemptId:attempt.attemptId};
  const closed=(starts:(pids:readonly number[])=>ReadonlyMap<number,number>|null)=>(r:any)=>closedSessionRow(r,server,{root,commandLine:()=>null,starts},()=>true,now);
  expect(closed(()=>new Map([[10696,createdAt+900_000]]))(row)).toBe(true);
  expect(()=>assertCompatibleWorkers(pin,server,[row],now,closed(()=>new Map([[10696,createdAt+900_000]])))).not.toThrow();
  // The owner itself started before its attempt, an unread start time proves nothing, and a start within the slack is the owner.
  for(const starts of [()=>new Map([[10696,createdAt-1000]]),()=>null,()=>new Map([[10696,createdAt+1000]])]){
   expect(closed(starts)(row)).toBe(false);
   expect(()=>assertCompatibleWorkers(pin,server,[row],now,closed(starts))).toThrow('peer state unknown');
  }
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the cached launch release rehashes only when a release file or folder changes',()=>{
 const root=fixture();
 try{
  const pin=launchRevision(root);
  expect(cachedLaunchRevision(root)).toBe(pin);expect(cachedLaunchRevision(root)).toBe(pin);
  writeFileSync(join(root,'research/notes.md'),'edit');writeFileSync(join(root,'scripts/worker.ts'),'export const changed=1;');
  expect(cachedLaunchRevision(root)).toBe(pin);
  writeFileSync(join(root,'scripts/swarm.ts'),'export const swarm=22;');
  const next=launchRevision(root);expect(next).not.toBe(pin);expect(cachedLaunchRevision(root)).toBe(next);
  writeFileSync(join(root,'vendor/rs-sdk/sdk/added.ts'),'export {};');
  expect(cachedLaunchRevision(root)).toBe(launchRevision(root));expect(launchRevision(root)).not.toBe(next);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('a file reached only through a type import is not in the release; a value import puts it in',()=>{
 const root=fixture();
 try{
  writeFileSync(join(root,'packages/core/src/types.ts'),'export interface Shape{n:number}\nexport const shape=1;\n');
  writeFileSync(join(root,'scripts/worker.ts'),"import {shared} from '../packages/core/src/shared';\nimport type {Shape} from '../packages/core/src/types';\nexport const s:Shape={n:shared};\n");
  expect(releaseFiles(['scripts/worker.ts'],root)).not.toContain('packages/core/src/types.ts');
  const pin=capabilityRevision(['scripts/worker.ts'],root);
  // The runtime never loads the file, so an edit of it keeps the release.
  writeFileSync(join(root,'packages/core/src/types.ts'),'export interface Shape{n:number;m?:number}\nexport const shape=2;\n');
  expect(capabilityRevision(['scripts/worker.ts'],root)).toBe(pin);
  writeFileSync(join(root,'scripts/worker.ts'),"import {shared} from '../packages/core/src/shared';\nimport {shape,type Shape} from '../packages/core/src/types';\nexport const s:Shape={n:shared+shape};\n");
  expect(releaseFiles(['scripts/worker.ts'],root)).toContain('packages/core/src/types.ts');
  const loaded=capabilityRevision(['scripts/worker.ts'],root);
  writeFileSync(join(root,'packages/core/src/types.ts'),'export interface Shape{n:number;m?:number}\nexport const shape=3;\n');
  expect(capabilityRevision(['scripts/worker.ts'],root)).not.toBe(loaded);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the whole-tree proof revision scans the imports of a file once for its bytes, in this process and the next',()=>{
 const root=mkdtempSync(join(tmpdir(),'worker-release-scan-'));
 try{
  for(const dir of [...workerSourceRoots,'packages/dashboard'])mkdirSync(join(root,dir),{recursive:true});
  for(const f of ['package.json','bun.lock','tsconfig.json'])writeFileSync(join(root,f),'original');
  writeFileSync(join(root,'scripts/worker.ts'),"import './helper';export const worker=1;");
  writeFileSync(join(root,'scripts/helper.ts'),'export const helper=1;');
  const scans=()=>{const before=sourceScans.count,value=workerSourceRevision(root);return{value,scanned:sourceScans.count-before};};
  const first=scans();expect(first.scanned).toBe(2);
  // The same bytes: the same revision and no scan.
  expect(scans()).toEqual({value:first.value,scanned:0});
  // A new process reads the record on the disk.
  forgetSourceScans();expect(scans()).toEqual({value:first.value,scanned:0});
  // Changed bytes of one file: a new revision and one scan.
  writeFileSync(join(root,'scripts/helper.ts'),'export const helper=2;');
  const changed=scans();expect(changed.scanned).toBe(1);expect(changed.value).not.toBe(first.value);
  // A file that fails the check is never recorded: each call scans it and refuses, including escaped specifiers.
  for(const bad of [
   "import '../packages/dashboard/server';",
   "import '../packages/\\u0064ashboard/server';",
   "import '../packages/\\x64ashboard/server';",
   "import '../packages/\\dashboard/server';",
   "import '\\x2e./packages/dashboard/server';",
   "import '../packages/dash\\\nboard/server';",
   "import '../packages/a\"b/../\\u0064ashboard/server';",
   'import "../packages/a\'b/../\\u0064ashboard/server";',
   "import('../packages/a`b/../\\u0064ashboard/server');",
   "import(`../packages/\n/../\\u0064ashboard/server`);",
  ]){
   writeFileSync(join(root,'scripts/worker.ts'),bad);
   for(let i=0;i<2;i++){forgetSourceScans();const before=sourceScans.count;expect(()=>workerSourceRevision(root),bad).toThrow('runtime imports non-runtime');expect(sourceScans.count-before,bad).toBe(1);}
  }
  // The first bytes of the file passed before, so they need no scan. A damaged record is no record.
  writeFileSync(join(root,'scripts/worker.ts'),"import './helper';export const worker=1;");
  const repaired=scans();expect(repaired.scanned).toBe(0);
  writeFileSync(join(root,'.practice/cache/release/source-scan.json'),'{');forgetSourceScans();
  expect(scans()).toEqual({value:repaired.value,scanned:2});
  // A comment mentioning a tooling root without importing it still passes.
  writeFileSync(join(root,'scripts/worker.ts'),"// mentions packages/dashboard only\nimport './helper';export const worker=1;");
  expect(()=>workerSourceRevision(root)).not.toThrow();
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the release closure parses a file once for its bytes and checks its paths on disk at each call',()=>{
 const root=fixture(),entry=['scripts/worker.ts'],worker=join(root,'scripts/worker.ts'),original=readFileSync(worker,'utf8');
 const parse=()=>{const before=linkParses.count,files=releaseFiles(entry,root);return{files,parsed:linkParses.count-before};};
 try{
  const first=parse();expect(first.parsed).toBeGreaterThan(0);
  // The disk store answers the next call (and the next process), with the same files.
  expect(parse()).toEqual({files:first.files,parsed:0});
  // Changed bytes parse again: the edited file, and the file its new import reaches.
  writeFileSync(worker,original+"export * from './other.js';\n");
  const added=parse();expect(added.parsed).toBe(2);expect(added.files).toContain('scripts/other.ts');
  // The first bytes are still in the store.
  writeFileSync(worker,original);
  expect(parse()).toEqual({files:first.files,parsed:0});
  // A stored parse still checks the disk: a literal path that a later file creates enters the release.
  writeFileSync(worker,original+"export const later=join(import.meta.dir,'..','knowledge','later.json');\n");
  expect(parse().files).not.toContain('knowledge/later.json');
  writeFileSync(join(root,'knowledge/later.json'),'[]');
  expect(parse()).toEqual({files:expect.arrayContaining(['knowledge/later.json']),parsed:0});
  // A damaged store is no store.
  writeFileSync(worker,original);
  writeFileSync(join(root,'.practice/cache/release/links.json'),'{');
  const repaired=parse();expect(repaired.files).toEqual(first.files);expect(repaired.parsed).toBeGreaterThan(0);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('bunfig top-level preloads pin the preloaded module closure without putting bunfig in releaseFiles or reading [test] preloads',()=>{
 const root=fixture();
 try{
  mkdirSync(join(root,'packages/planner/src'),{recursive:true});
  mkdirSync(join(root,'packages/planner/data'),{recursive:true});
  writeFileSync(join(root,'packages/planner/data/routes.json'),'{"routes":1}');
  writeFileSync(join(root,'packages/planner/src/catalog.ts'),"export const data='packages/planner/data/routes.json';\n");
  writeFileSync(join(root,'packages/planner/src/preload-sample.ts'),"export function load(){return require('./catalog');}\n");
  writeFileSync(join(root,'packages/planner/src/test-only-preload.ts'),'export const onlyForTest=1;\n');
  expect(releaseFiles(['scripts/worker.ts'],root)).not.toContain('packages/planner/src/preload-sample.ts');
  writeFileSync(join(root,'bunfig.toml'),[
   'preload = ["./packages/planner/src/preload-sample.ts"]',
   '',
   '[test]',
   'preload = ["./packages/planner/src/preload-sample.ts", "./packages/planner/src/test-only-preload.ts"]',
   '',
  ].join('\n'));
  const files=releaseFiles(['scripts/worker.ts'],root);
  expect(files).toContain('packages/planner/src/preload-sample.ts');
  expect(files).toContain('packages/planner/src/catalog.ts');
  expect(files).toContain('packages/planner/data/routes.json');
  expect(files).not.toContain('packages/planner/src/test-only-preload.ts');
  expect(files).not.toContain('bunfig.toml');
  const pin=cachedReleaseFor(['scripts/worker.ts'],root);
  writeFileSync(join(root,'packages/planner/data/routes.json'),'{"routes":2}');
  const afterData=cachedReleaseFor(['scripts/worker.ts'],root);
  expect(afterData).not.toBe(pin);
  writeFileSync(join(root,'bunfig.toml'),'preload = ["./packages/planner/src/preload-sample.ts", "./packages/planner/src/test-only-preload.ts"]\n');
  expect(releaseFiles(['scripts/worker.ts'],root)).toContain('packages/planner/src/test-only-preload.ts');
  expect(cachedReleaseFor(['scripts/worker.ts'],root)).not.toBe(afterData);
  writeFileSync(join(root,'bunfig.toml'),'preload = ["./packages/planner/src/missing.ts"]\n');
  expect(()=>releaseFiles(['scripts/worker.ts'],root)).toThrow('release preload unresolved');
 }finally{rmSync(root,{recursive:true,force:true});}

 const repo=resolve(import.meta.dir,'../../..');
 const repoFiles=releaseFiles(['packages/core/src/host.ts'],repo);
 expect(repoFiles).toContain('packages/core/src/host.ts');
});

test('assertLiveWorkerRelease resolves confirmed legacy logout proofs even when .practice/live/session-lifecycle exists', async () => {
 const { beginSessionAttempt } = await import('../src/session-lifecycle');
 const root = fixture(), server = 'rs-sdk-demo.fly.dev';
 try {
  const pin = capabilityRevision(['scripts/worker.ts'], root), env = { WORKER_RELEASE: pin, WORKER_ENTRY: 'scripts/worker.ts' };
  const liveLc = join(root, '.practice/live/session-lifecycle'), legacyLc = join(root, '.practice/session-lifecycle');
  const liveAttempt = beginSessionAttempt({ account: 'FreshPeer', server }, { root: liveLc });
  liveAttempt.record('connected'); liveAttempt.record('ready'); liveAttempt.record('ended', 'logged-out');
  const legacyAttempt = beginSessionAttempt({ account: 'LegacyPeer', server }, { root: legacyLc });
  legacyAttempt.record('connected'); legacyAttempt.record('ready'); legacyAttempt.record('ended', 'logged-out');
  writeFileSync(join(root, '.practice/status/LegacyPeer.json'), JSON.stringify({
   name: 'LegacyPeer', server, result: '', at: Date.now() - 600_000, workRevision: pin, sessionAttemptId: legacyAttempt.attemptId,
  }));
  expect(() => assertLiveWorkerRelease(server, env, root)).not.toThrow();
 } finally { rmSync(root, { recursive: true, force: true }); }
});

test('assertLiveWorkerReleaseAsync batches all stale peer PIDs into one async lookup without blocking', async () => {
 const { beginSessionAttempt } = await import('../src/session-lifecycle');
 const root = fixture(), server = 'rs-sdk-demo.fly.dev', now = 1_750_000_000_000;
 try {
  const pin = capabilityRevision(['scripts/worker.ts'], root), env = { WORKER_RELEASE: pin, WORKER_ENTRY: 'scripts/worker.ts' };
  const lc = join(root, '.practice/live/session-lifecycle');
  const statusDir = join(root, '.practice/live/status');
  mkdirSync(statusDir, { recursive: true });
  const a1 = beginSessionAttempt({ account: 'StaleA', server }, { root: lc, now: () => now - LOST_SESSION_DROP_MS - 60_000, owner: { pid: 51001, coordinatorRunId: null, workerRelease: null, script: 'scripts/worker.ts', role: null, participants: null } });
  const a2 = beginSessionAttempt({ account: 'StaleB', server }, { root: lc, now: () => now - LOST_SESSION_DROP_MS - 60_000, owner: { pid: 51002, coordinatorRunId: null, workerRelease: null, script: 'scripts/worker.ts', role: null, participants: null } });
  writeFileSync(join(statusDir, 'StaleA.json'), JSON.stringify({ name: 'StaleA', server, result: '', at: now - LOST_SESSION_DROP_MS - 10_000, workRevision: '0'.repeat(64), sessionAttemptId: a1.attemptId }));
  writeFileSync(join(statusDir, 'StaleB.json'), JSON.stringify({ name: 'StaleB', server, result: '', at: now - LOST_SESSION_DROP_MS - 10_000, workRevision: '0'.repeat(64), sessionAttemptId: a2.attemptId }));
  let calls = 0;
  let seenPids: number[] = [];
  await assertLiveWorkerReleaseAsync(server, env, root, {
   now,
   alive: () => true,
   fetchProcessInfo: async pids => {
    calls++;
    seenPids = [...pids].sort((x, y) => x - y);
    return new Map([
     [51001, { createdAt: now - 5_000, commandLine: null }],
     [51002, { createdAt: now - LOST_SESSION_DROP_MS - 90_000, commandLine: 'bun scripts/other-process.ts' }],
    ]);
   },
  });
  expect(calls).toBe(1);
  expect(seenPids).toEqual([51001, 51002]);
 } finally { rmSync(root, { recursive: true, force: true }); }
});

test('assertLiveWorkerReleaseAsync drops dead-PID peer past PEER_STALE_MS without 170s block, and isWorkerReleaseHold matches prefixed holds', async () => {
 const { beginSessionAttempt } = await import('../src/session-lifecycle');
 const root = fixture(), server = 'rs-sdk-demo.fly.dev', now = 1_750_000_000_000;
 try {
  const pin = capabilityRevision(['scripts/worker.ts'], root), env = { WORKER_RELEASE: pin, WORKER_ENTRY: 'scripts/worker.ts' };
  const lc = join(root, '.practice/live/session-lifecycle');
  const statusDir = join(root, '.practice/live/status');
  mkdirSync(statusDir, { recursive: true });
  const attempt = beginSessionAttempt(
   { account: 'DeadPeer', server },
   { root: lc, now: () => now - PEER_STALE_MS - 10_000, owner: { pid: 999999, coordinatorRunId: null, workerRelease: null, script: 'scripts/worker.ts', role: null, participants: null } },
  );
  attempt.record('connected'); attempt.record('ready');
  writeFileSync(join(statusDir, 'DeadPeer.json'), JSON.stringify({
   name: 'DeadPeer', server, result: '', at: now - PEER_STALE_MS - 5_000, pid: 999999, workRevision: '0'.repeat(64), sessionAttemptId: attempt.attemptId,
  }));
  await expect(assertLiveWorkerReleaseAsync(server, env, root, {
   now,
   alive: () => false,
  })).resolves.toBeUndefined();

  expect(isWorkerReleaseHold('RESULT fail script threw: no worker progress: active legacy/different release')).toBe(true);
  expect(isWorkerReleaseHold('[BotA] RESULT fail no worker progress: release peer state unknown')).toBe(true);
  expect(isWorkerReleaseHold('RESULT fail normal network disconnect')).toBe(false);
 } finally { rmSync(root, { recursive: true, force: true }); }
});

test('closure excludes offline knowledge datasets on folder scan unless explicitly named', () => {
 const root = fixture();
 try {
  writeFileSync(join(root, 'knowledge/item-sources.json'), '{}');
  writeFileSync(join(root, 'knowledge/dbtables.json'), '{}');
  mkdirSync(join(root, 'knowledge/ubermouse'), { recursive: true });
  writeFileSync(join(root, 'knowledge/ubermouse/world.json'), '{}');
  writeFileSync(join(root, 'scripts/reader.ts'), "import {join} from 'node:path';export const r=(n:string)=>join(import.meta.dir,'..','knowledge',n);\n");
  const folderFiles = releaseFiles(['scripts/reader.ts'], root);
  expect(folderFiles).toContain('knowledge/npcs.json');
  expect(folderFiles).not.toContain('knowledge/item-sources.json');
  expect(folderFiles).not.toContain('knowledge/dbtables.json');
  expect(folderFiles).not.toContain('knowledge/ubermouse/world.json');

  writeFileSync(join(root, 'scripts/reader.ts'), "const p = new URL('../knowledge/item-sources.json', import.meta.url);\n");
  expect(releaseFiles(['scripts/reader.ts'], root)).toContain('knowledge/item-sources.json');
 } finally { rmSync(root, { recursive: true, force: true }); }
});

test('closure literal scanner ignores regex quotes and new() args while joining contextual-keyword calls and templates', () => {
 const root = fixture();
 try {
  mkdirSync(join(root, 'knowledge/sub'), { recursive: true });
  mkdirSync(join(root, 'packages/only-new'), { recursive: true });
  writeFileSync(join(root, 'knowledge/sub/tpl.json'), '{}');
  for (const name of ['in-regex.ts', 'after-if-regex.ts', 'after-bang-regex.ts']) {
   writeFileSync(join(root, 'scripts', name), 'export const x = 1;\n');
  }
  for (const name of ['new-arg.ts', 'ctx-call.ts']) {
   writeFileSync(join(root, 'packages/only-new', name), 'export const x = 1;\n');
  }
  writeFileSync(join(root, 'scripts/scan-edges.ts'), [
   "const re1 = /require\\('scripts\\/in-regex\\.ts'\\)/;",
   "const check = (ok: boolean, s: string) => { if (ok) /'scripts\\/after-if-regex\\.ts'/.test(s); return !/'scripts\\/after-bang-regex\\.ts'/.test(s); };",
   "const fn = new Function('packages', 'only-new', 'new-arg.ts', 'return 1;');",
   "const get = (a: string, b: string, c: string) => a + '/' + b + '/' + c;",
   "const joined = get('packages', 'only-new', 'ctx-call.ts');",
   "const tpl = (name: string) => `knowledge/sub/${name}`;",
   "export { re1, check, fn, joined, tpl };",
  ].join('\n'));
  const files = releaseFiles(['scripts/scan-edges.ts'], root);
  expect(files).toContain('packages/only-new/ctx-call.ts');
  expect(files).toContain('knowledge/sub/tpl.json');
  expect(files).not.toContain('scripts/in-regex.ts');
  expect(files).not.toContain('scripts/after-if-regex.ts');
  expect(files).not.toContain('scripts/after-bang-regex.ts');
  expect(files).not.toContain('packages/only-new/new-arg.ts');
 } finally { rmSync(root, { recursive: true, force: true }); }
});
