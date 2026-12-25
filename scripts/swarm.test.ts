import { test, expect, describe, afterEach } from 'bun:test';
import { demandCandidates,supervisorCommand,completeJobCandidates,admitRecovery,botCountEnv,persistentEnd,writeStateFile,pinControllerRelease,START_BUDGET_GB,guardTick,MAX_FAILED_TICKS,endRecordWriter } from '../packages/fleet/src/swarm';
import { assertWorkerRelease } from '../packages/core/src/worker-release';

test('a controller restarted with no pin, or respawned with a stale one, pins the source it starts on',()=>{
 // A restart from the launch record has no pin, and recovery admission refuses every account.
 const restarted:Record<string,string|undefined>={DEMO_OK:'1'};
 expect(()=>assertWorkerRelease(restarted)).toThrow('no worker progress: release pin missing; live starts paused');
 pinControllerRelease(restarted,'a'.repeat(64));
 expect(restarted).toEqual({DEMO_OK:'1',WORKER_RELEASE:'a'.repeat(64)});
 // A live-reload respawn inherits the old controller's pin and any entry: both give way to the new start source.
 const respawned:Record<string,string|undefined>={WORKER_RELEASE:'b'.repeat(64),WORKER_ENTRY:'scripts/aio-logistics.ts'};
 pinControllerRelease(respawned,'c'.repeat(64));
 expect(respawned).toEqual({WORKER_RELEASE:'c'.repeat(64)});
});

test('recovery uses the real admission policy, including inherited startup reserves, before checking release',()=>{
 const v={account:'Rod',active:[] as string[],running:0,external:0,pending:0,freeGB:10,minFreeGB:0,maxBots:17};let releases=0;
 expect(()=>admitRecovery(v,()=>{releases++;})).not.toThrow();expect(releases).toBe(1);
 for(const patch of [{active:['rod']},{running:17},{external:17},{pending:1,freeGB:FREE_FLOOR_GB+START_BUDGET_GB*1.5}])expect(()=>admitRecovery({...v,...patch},()=>{releases++;})).toThrow();
 expect(releases).toBe(1);expect(()=>admitRecovery(v,()=>{throw Error('source changed');})).toThrow('source changed');
});

test('orchestrator reserves every distinct participant and rejects conflicting modes and arguments',()=>{
 const job:Job={accounts:['Donor','Receiver'],orchestrate:true,host:false,script:'scripts/handoff-inputs.ts',enabled:true,args:['batch']};
 const parsed=parseJob(job);expect(parsed).toEqual({key:'order:Donor+Receiver',accounts:['Donor','Receiver'],host:false,job});
 for(const patch of [{host:true},{account:'Donor'},{accounts:['Donor','donor']},{accounts:['Donor','bad/name']},{accounts:[]},{accounts:['Donor']},{args:[1]},{maxRestarts:-1}])
  expect(parseJob({...job,...patch} as Job)).toHaveProperty('error');
 if('error' in parsed)throw Error(parsed.error);
 expect(overlappingRun([parsed],['receiver'])).toBe(parsed);
 expect(completeJobCandidates(parsed,{start:['Donor'],blocked:{Receiver:'paused: stop file'}})).toEqual({start:[],blocked:{Donor:'waiting: all orchestrator participants required',Receiver:'paused: stop file'}});
 expect(completeJobCandidates(parsed,{start:['Donor','Receiver'],blocked:{}}).start).toEqual(['Donor','Receiver']);
});

test('supervisor commands forward participants and arguments with bounded orchestrator restarts',()=>{
 const order:Job={accounts:['Donor','Receiver'],orchestrate:true,host:false,script:'scripts/handoff-inputs.ts',enabled:true,args:['batch','2']};
 for(const job of [order,{...order,maxRestarts:3},{account:'Donor',script:'scripts/worker.ts',enabled:true,args:['target','2']},{account:'Donor',script:'scripts/worker.ts',enabled:true,maxRestarts:0}]){
  const p=parseJob(job);if('error' in p)throw Error(p.error);
  const command=supervisorCommand(p,p.accounts);
  expect(command).toEqual(['bun','--smol','packages/practice/src/supervise.ts','Donor',job.script,String(job.maxRestarts??(job.orchestrate?0:20)),...(job.orchestrate?['Receiver']:[]),...(job.args??[])]);
 }
 expect(missionSignature({...order,args:['batch','3']})).not.toBe(missionSignature(order));
 expect(missionSignature({...order,orchestrate:false})).not.toBe(missionSignature(order));
 expect(missionSignature({account:'Donor',script:'worker.ts',enabled:true,args:[],orchestrate:false})).toBe(JSON.stringify(['worker.ts',false,['donor'],[]]));
 const host=parseJob({accounts:['Donor','Receiver'],host:true,script:'worker.ts',enabled:true});if('error' in host)throw Error(host.error);
 expect(supervisorCommand(host,host.accounts)).toEqual(['bun','packages/practice/src/supervise-host.ts','worker.ts','20','Donor','Receiver']);
});

test('no demand cannot hide a retained failure, stop marker or release hold',()=>{
 for(const reason of ['blocked after 1 runs']){
  const selection=startable(['Courier'],true,new Map([['Courier',{reason}]]),()=>Infinity);
  expect(demandCandidates(selection,()=>{throw Error('not eligible for demand check');})).toBe(selection);
 }
 const mixed={start:['Ready'],blocked:{Courier:'ended: blocked after 1 runs'}};
 expect(demandCandidates(mixed,()=> 'waiting offline: no demand')).toEqual({start:[],blocked:{Courier:'ended: blocked after 1 runs',Ready:'waiting offline: no demand'}});
 // A release pause starts again; the swarm checks the release pin itself before a non-standing start.
 expect(startable(['Courier'],true,new Map([['Courier',{reason:'release-paused'}]]),()=>Infinity).start).toEqual(['Courier']);
});
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { hasPayout } from '../packages/core/src/bank-demand';
import { supervise } from '../packages/practice/src/supervise';
import { enabledByAccount, foreignRun, endedForGood, isReservation, parseJob, startable, loadEnded, applyEndRepair, persistEnded, supervisorEndLine, activeExternalLive, pendingStartupCount, admissionDecision, startReserve, missionSignature, overlappingRun, observeEnabled, applyResume, ownedPayoutWaiting,foodSupplyDemand,type Job,type RepairProofs,
    applyScriptQualification, holdCandidates, loadHolds, persistHolds, currentLogout, defaultRepairProofs, applyKitRestored, endsOfRun, diedAccountsOf, openHold, type ScriptHold } from '../packages/fleet/src/swarm';
import { beginSessionAttempt, readLogoutProof, verifyLegacyLogout } from '../packages/core/src/session-lifecycle';
import { liveLogoutRef } from '../packages/core/src/session-admission';
import { createHash } from 'node:crypto';
import { FREE_FLOOR_GB } from '../packages/core/src/memory';

const rev=(script:string)=>JSON.stringify([script,false,['x'],[]]);
const proofRef={server:'rs-sdk-demo.fly.dev',proof:{kind:'producer' as const,attemptId:'A'}};
const confirmed:RepairProofs={readProof:(account,server)=>({state:'confirmed',account,server,domain:'live',attemptId:'A',loggedOutAt:1,ownerRun:null,receiptSha256:'0'.repeat(64)}),
    verifyLegacy:()=>({state:'refused',reason:'not used'})};
// Real producer receipts in a test-owned root, read back through the same reader the controller uses.
const LIVE='rs-sdk-demo.fly.dev';
const owner={pid:1,coordinatorRunId:'run-1',workerRelease:null,script:'test',role:null,participants:null};
function lifecycleProofs(root:string):RepairProofs{return {readProof:(a,s)=>readLogoutProof(a,s,{root}),verifyLegacy:c=>verifyLegacyLogout(c,{root})};}
function loggedOut(root:string,account:string,server=LIVE){const a=beginSessionAttempt({account,server},{root,owner});a.record('connected');a.record('ready');a.record('ended','logged-out');a.record('logout','logged-out');return a;}

test('an exact scoped repair clears one failure without clearing other failures or stealing a live session', () => {
    const dir=mkdtempSync(join(tmpdir(),'swarm-repair-')),file=join(dir,'ends.json');
    try {
        const ended=new Map([['Repaired',{at:100,reason:'died',revision:rev('scripts/fight.ts')}],['Other',{at:101,reason:'blocked',revision:rev('scripts/fight.ts')}]]);
        const request={account:'Repaired',endedAt:100,...proofRef};
        expect(applyEndRepair(request,ended,['repaired'],confirmed).changed).toBe(false);
        expect(ended.get('Repaired')?.reason).toBe('died');
        expect(applyEndRepair({...request,endedAt:99},ended,[],confirmed).changed).toBe(false);
        expect(applyEndRepair(request,ended,[],confirmed).changed).toBe(true);
        expect(ended.has('Repaired')).toBe(false);expect(ended.get('Other')?.reason).toBe('blocked');
        persistEnded(file,ended);expect(loadEnded(file).get('Other')?.reason).toBe('blocked');
        expect(startable(['Repaired','Other'],true,ended,()=>1,()=>200,'new').start).toEqual([]);
        expect(startable(['Repaired'],true,ended,()=>31000,()=>200,'new').start).toEqual(['Repaired']);
    } finally {rmSync(dir,{recursive:true,force:true});}
});

test('invalid end-state files fail closed at startup and legacy duplicate-case entries dedupe to latest', () => {
    const dir=mkdtempSync(join(tmpdir(),'swarm-repair-bad-')),file=join(dir,'ends.json');
    try {
        const ended=new Map([['Worker',{at:100,reason:'died'}]]);
        for(const raw of ['{','[]','null','{"Worker":{"at":100}}','{"Worker":{"at":-1,"reason":"done"}}']){
            writeFileSync(file,raw);
            expect(readFileSync(file,'utf8')).toBe(raw);
            expect(()=>loadEnded(file)).toThrow();
        }
        // Duplicate-case legacy records dedupe to the newest timestamp regardless of key order.
        writeFileSync(file,'{"Spitroaster":{"at":100,"reason":"blocked"},"spitroaster":{"at":200,"reason":"done"}}');
        const newerSecond=loadEnded(file);
        expect([...newerSecond.entries()]).toEqual([['spitroaster',{at:200,reason:'done'}]]);
        writeFileSync(file,'{"Spitroaster":{"at":300,"reason":"died"},"spitroaster":{"at":200,"reason":"done"}}');
        const newerFirst=loadEnded(file);
        expect([...newerFirst.entries()]).toEqual([['Spitroaster',{at:300,reason:'died'}]]);
        // persistEnded also normalizes duplicate-case maps on write.
        persistEnded(file,new Map([['Spitroaster',{at:100,reason:'blocked'}],['spitroaster',{at:250,reason:'done'}]]));
        expect([...loadEnded(file).entries()]).toEqual([['spitroaster',{at:250,reason:'done'}]]);
        rmSync(file);
        expect(ended.get('Worker')?.reason).toBe('died');
        expect(loadEnded(file).size).toBe(0);
    } finally {rmSync(dir,{recursive:true,force:true});}
});

test('invalid, stale and repeated repair requests cannot reopen completed work or clear a newer failure', () => {
    const dir=mkdtempSync(join(tmpdir(),'swarm-repair-silent-')),file=join(dir,'ends.json');
    try {
        const ended=new Map<string,any>([['Worker',{at:100,reason:'done',revision:'mission'}]]);
        persistEnded(file,new Map([['Worker',{at:100,reason:'done',revision:'mission'}]]));
        const raw=readFileSync(file,'utf8');
        for (const request of [null,[],{},'Worker',{account:'Worker',endedAt:-1},{account:'../Worker',endedAt:100},{account:'Worker',endedAt:100,...proofRef}])
            expect(applyEndRepair(request,ended,[],confirmed).changed).toBe(false);
        expect(ended.get('Worker')).toEqual({at:100,reason:'done',revision:'mission'});
        expect(readFileSync(file,'utf8')).toBe(raw);
        ended.set('Worker',{at:200,reason:'died',revision:rev('scripts/fight.ts')});
        expect(applyEndRepair({account:'Worker',endedAt:100,...proofRef},ended,[],confirmed).changed).toBe(false);
        expect(applyEndRepair({account:'Worker',endedAt:200,...proofRef},ended,[],confirmed).changed).toBe(true);
        expect(applyEndRepair({account:'Worker',endedAt:200,...proofRef},ended,[],confirmed)).toEqual({changed:false,reason:'already clear'});
    } finally {rmSync(dir,{recursive:true,force:true});}
});

test('food courier admission needs owned active low-food farm and dated cooked source bank; default jobs stay unchanged',()=>{
    const now=100000,owned=new Set(['farm','cook']);
    const job:Job={account:'Courier',script:'scripts/aio-logistics.ts',args:['food-courier'],enabled:true,whenFoodLowFrom:['Farm'],foodSourceAccount:'Cook'};
    const farm={name:'Farm',server:'rs-sdk-demo.fly.dev',at:now-1000,result:'',bankAt:now-2000,bank:[{id:333,count:50}],inventory:[{id:329,count:25}]};
    const cook={name:'Cook',server:'rs-sdk-demo.fly.dev',at:now,result:'',bankAt:now-5000,bank:[{id:329,count:100}]};
    const demand=(f:any=farm,c:any=cook,j:Job=job,o=owned)=>foodSupplyDemand(j,[f,c],o,now);
    expect(demand()).toBe(true);
    expect(demand({...farm,inventory:[{id:329,count:30}]})).toBe(false); // exactly80 is not low
    expect(demand({...farm,inventory:[{id:330,count:30}]})).toBe(false); // incoming cooked notes count too
    for(const change of [{at:now-30000},{at:now+1},{result:'ok paused'},{server:'localhost:8888'},{name:'Other'},
        {bank:null},{bankAt:null},{bankAt:now+1},{bank:[{name:'Trout',count:1}]}])expect(demand({...farm,...change})).toBe(false);
    for(const change of [{at:now-30000},{at:now+1},{result:'ok stopped'},{bankAt:undefined},{bankAt:now+1},{server:'localhost:8888'},{name:'Other'},
        {bank:[{id:329,count:99}]},{bank:[{id:331,count:1000}]},{bank:[{id:330,count:1000}]}])expect(demand(farm,{...cook,...change})).toBe(false);
    expect(demand(farm,cook,job,new Set(['cook']))).toBe(false);expect(demand(farm,cook,job,new Set(['farm']))).toBe(false);
    expect(demand(farm,cook,{...job,script:'scripts/goldfarm.ts'})).toBe(false);
    expect(demand(farm,cook,{...job,whenFoodLowFrom:undefined})).toBe(false);
    expect(demand(farm,cook,{...job,foodLowBelow:75})).toBe(false);
    expect(demand(farm,cook,{...job,sourceFoodMinimum:101})).toBe(false);
});

test('only confirmed success repeats; operator stop and no-food remain paused beyond30seconds and restart', async () => {
    const dir=mkdtempSync(join(tmpdir(),'swarm-pause-'));
    try {
        const food=await supervise({run:async()=>({stdout:'RESULT fail no food',exitCode:1}),stopped:()=>false,pause:async()=>{},maxRestarts:20});
        const ended=new Map([['Food',{at:100,reason:`${food.reason} after ${food.runs} runs`}],['Operator',{at:100,reason:'stopped after 1 runs'}],['Unknown',{at:100,reason:'exit 0'}]]);
        const file=join(dir,'ends.json');persistEnded(file,ended);
        for(const records of [ended,loadEnded(file)]) expect(startable(['Food','Operator','Unknown'],true,records,()=>60_000).start).toEqual([]);
        // A pre-existing stop file also wins when no end is available at startup.
        expect(startable(['Startup'],true,new Map(),()=>Infinity,undefined,undefined,()=>true).blocked.Startup).toContain('paused');
        expect(endedForGood({reason:'done unexpectedly'},true)).toBe(true);
    } finally {rmSync(dir,{recursive:true,force:true});}
});

test('an observed disable-enable explicitly resumes paused work once, only after active run settles', () => {
    const previous=new Map<string,boolean>(),pending=new Set<string>(),ended=new Map([['Worker',{at:100,reason:'stopped after 1 runs'}]]);
    let clears=0;const clear=()=>{clears++;};
    observeEnabled(['Worker'],true,previous,pending); // startup is not a resume
    expect(applyResume(['Worker'],false,ended,pending,clear)).toBe(false);
    observeEnabled(['worker'],false,previous,pending);
    observeEnabled(['Worker'],true,previous,pending);
    expect(applyResume(['Worker'],true,ended,pending,clear)).toBe(false);
    expect(clears).toBe(0);expect(ended.has('Worker')).toBe(true);
    expect(applyResume(['Worker'],false,ended,pending,clear)).toBe(true);
    expect(clears).toBe(1);expect(ended.size).toBe(0);
    expect(startable(['Worker'],false,ended,()=>60_000).start).toEqual(['Worker']);
    ended.set('Worker',{at:200,reason:'stopped after 1 runs'});
    expect(applyResume(['Worker'],false,ended,pending,clear)).toBe(false);
    expect(startable(['Worker'],true,ended,()=>60_000).start).toEqual([]);
});

test('explicit resume preserves death/no-progress/exhausted retries and does not reset done work', () => {
    for(const reason of ['died','blocked after 1 runs','gave-up after 21 runs','done after 1 runs']) {
        const ended=new Map([['worker',{at:100,reason}]]),pending=new Set(['worker']);let clears=0;
        expect(applyResume(['Worker'],false,ended,pending,()=>{clears++;})).toBe(false);
        expect(clears).toBe(0);expect(ended.get('worker')?.reason).toBe(reason);
    }
});

test('mission identity includes actual work and canonical env but excludes display and enable fields', () => {
    const job = {account:'Ore',script:'scripts/gather-ore.ts',enabled:true,env:{B:'2',A:'1'}};
    const sig = missionSignature(job);
    expect(missionSignature({...job,account:'ore',env:{A:'1',B:'2',BATCH_UNITS:'40',DEMAND_ID:'d:1',BRAIN_DEMAND_ID:'d:2'},enabled:false,goal:'new label',note:'reviewed',role:'miner',repeat:true})).toBe(sig);
    expect(missionSignature({...job,env:{A:'1',B:'3'}})).not.toBe(sig);
    expect(missionSignature({...job,script:'scripts/smelt-bars.ts'})).not.toBe(sig);
    expect(missionSignature({script:job.script,enabled:true,host:true,accounts:['Ore']})).not.toBe(sig);
    expect(missionSignature({script:job.script,enabled:true,host:true,accounts:['Ore','Bars']}))
        .not.toBe(missionSignature({script:job.script,enabled:true,host:true,accounts:['Bars','Ore']}));
});

test('new bounded mission starts once after success; same mission and note edits remain quiet', () => {
    const job={account:'Ore',script:'ore.ts',env:{TARGET:'10'},enabled:true,repeat:false};
    const old=missionSignature(job), next=missionSignature({...job,env:{TARGET:'20'}});
    const ended=new Map([['Ore',{at:100,reason:'done after 1 runs',revision:old}]]);
    expect(startable(['ore'],false,ended,()=>1,()=>90,old).start).toEqual([]);
    expect(startable(['ore'],false,ended,()=>1,()=>90,missionSignature({...job,note:'done'})).start).toEqual([]);
    expect(startable(['ore'],false,ended,()=>1,()=>90,next).start).toEqual(['ore']);
    // Actual end captures the new launched revision. Repeated reads never relogin.
    ended.set('Ore',{at:200,reason:'done after 1 runs',revision:next});
    for(let i=0;i<3;i++) expect(startable(['ore'],false,ended,()=>1,()=>190,next).start).toEqual([]);
});

test('completed bounded mission identity survives controller restart; only changed work or repeat can start', () => {
    const dir=mkdtempSync(join(tmpdir(),'swarm-success-'));
    try {
        const job={account:'Buyer',script:'scripts/aio-market.ts',enabled:true,repeat:false,env:{PROFILE:'tips',STOCK_TARGET:'20'}};
        const revision=missionSignature(job),file=join(dir,'ends.json');
        persistEnded(file,new Map([['Buyer',{at:100,reason:'done after 1 runs',revision}]]));
        const loaded=loadEnded(file);
        expect(loaded.get('Buyer')).toEqual({at:100,reason:'done after 1 runs',revision});
        for(let i=0;i<3;i++) expect(startable(['Buyer'],false,loadEnded(file),()=>60_000,undefined,revision).start).toEqual([]);
        expect(startable(['Buyer'],false,loaded,()=>60_000,undefined,missionSignature({...job,note:'updated note'})).start).toEqual([]);
        const changed=missionSignature({...job,env:{...job.env,STOCK_TARGET:'40'}});
        expect(startable(['Buyer'],false,loaded,()=>1,()=>90,changed).start).toEqual(['Buyer']);
        expect(startable(['Buyer'],true,loaded,()=>1,()=>90,revision).start).toEqual(['Buyer']);
        expect(startable(['Buyer'],true,loaded,()=>1,()=>101,revision).start).toEqual([]);
        // The replacement mission's end overwrites the prior revision on disk.
        loaded.set('Buyer',{at:200,reason:'done after 1 runs',revision:changed});persistEnded(file,loaded);
        expect(startable(['Buyer'],false,loadEnded(file),()=>60_000,undefined,changed).start).toEqual([]);
    } finally {rmSync(dir,{recursive:true,force:true});}
});

test('revision changes preserve failure, stop, unknown and fresh manual-session ownership', () => {
    for(const reason of ['died','blocked after 1 runs','gave-up after 21 runs','stopped after 1 runs','exit 0','done unexpectedly']) {
        const ended=new Map([['Ore',{at:100,reason,revision:'old'}]]);
        expect(startable(['Ore'],false,ended,()=>Infinity,()=>90,'new').start).toEqual([]);
    }
    const success=new Map([['Ore',{at:100,reason:'done',revision:'old'}]]);
    expect(startable(['Ore'],false,success,()=>1,()=>101,'new').blocked.Ore).toContain('external');
    expect(startable(['Ore'],false,success,()=>1,undefined,'new').blocked.Ore).toContain('external');
    expect(startable(['Ore'],false,new Map([['Ore',{at:100,reason:'done'}]]),()=>Infinity,()=>90,'new').start).toEqual([]);
});

test('an end of a different job does not hold a static job of the account', () => {
    // A brain chain job stopped by a stop file, then a static live-runner job replaced it (same worker release).
    const brain=missionSignature({account:'MoreHaggis',script:'scripts/chain.ts',enabled:true,repeat:true,env:{BRAIN_ACTIVITY_ID:'gather:foraging-flax',ROUNDS:'1'},args:[
        'scripts/aio-logistics.ts RECOVERY_TARGET_HUB=varrock_west -- walk-to 3185 3436 0 --or=2619,3332,0 --or-bank',
        'scripts/aio-skiller.ts DEMAND_ID=goal:supply_chain:1779 BATCH_UNITS=28 -- foraging flax']});
    expect(brain).toBe('["scripts/chain.ts",false,["morehaggis"],[["BRAIN_ACTIVITY_ID","gather:foraging-flax"],["ROUNDS","1"]],false,["scripts/aio-logistics.ts RECOVERY_TARGET_HUB=varrock_west -- walk-to 3185 3436 0 --or=2619,3332,0 --or-bank","scripts/aio-skiller.ts DEMAND_ID=goal:supply_chain:1779 BATCH_UNITS=28 -- foraging flax"]]');
    const live={account:'MoreHaggis',script:'scripts/ironman-live-run/live-runner.ts',enabled:true,repeat:false,args:['--account','MoreHaggis','--alt','Mightyrod','--plan','optimized','--resume','--ready-only']};
    const liveSig=missionSignature(live),rel='c60ceb';
    const ended=new Map([['MoreHaggis',{at:100,reason:'stopped after 1 runs',revision:brain,release:rel}]]);
    expect(startable(['MoreHaggis'],false,ended,()=>Infinity,undefined,liveSig,()=>false,()=>false,rel).start).toEqual(['MoreHaggis']);
    // The owner stop file still holds it.
    expect(startable(['MoreHaggis'],false,ended,()=>Infinity,undefined,liveSig,()=>true,()=>false,rel).blocked.MoreHaggis).toBe('paused: stop file');
    // A fresh status of a session the swarm did not start still holds it.
    expect(startable(['MoreHaggis'],false,ended,()=>1,()=>200,liveSig,()=>false,()=>false,rel).blocked.MoreHaggis).toContain('external');
    // A stop of the static job itself still holds it.
    const own=new Map([['MoreHaggis',{at:200,reason:'stopped after 1 runs',revision:liveSig,release:rel}]]);
    expect(startable(['MoreHaggis'],false,own,()=>Infinity,undefined,liveSig,()=>false,()=>false,rel).blocked.MoreHaggis).toBe('ended: stopped after 1 runs');
    // A death of the other job still holds it.
    const died=new Map([['MoreHaggis',{at:100,reason:'died',revision:brain,release:rel}]]);
    expect(startable(['MoreHaggis'],false,died,()=>Infinity,undefined,liveSig,()=>false,()=>false,rel).blocked.MoreHaggis).toBe('ended: died');
});

test('a brain job end does not hold a static job of the same script; a static job edit still holds', () => {
    const job={account:'Rod',script:'scripts/aio-skiller.ts',enabled:true,repeat:false,args:['fishing','shrimp']};
    const brain=missionSignature({...job,env:{BRAIN_ACTIVITY_ID:'gather:fishing-shrimp'}});
    const staticSig=missionSignature(job),edited=missionSignature({...job,env:{TARGET_LEVEL:'20'}});
    for(const reason of ['stopped after 1 runs','blocked after 2 runs','gave-up after 3 runs','exit 1']) {
        const fromBrain=new Map([['Rod',{at:100,reason,revision:brain}]]);
        expect(startable(['Rod'],false,fromBrain,()=>Infinity,undefined,staticSig,()=>false,()=>false).start).toEqual(['Rod']);
        // The same script under another static revision: held, as before.
        const fromStatic=new Map([['Rod',{at:100,reason,revision:staticSig}]]);
        expect(startable(['Rod'],false,fromStatic,()=>Infinity,undefined,edited,()=>false,()=>false).blocked.Rod).toBe(`ended: ${reason}`);
    }
    expect(startable(['Rod'],false,new Map([['Rod',{at:100,reason:'died',revision:brain}]]),()=>Infinity,undefined,staticSig,()=>false,()=>false).start).toEqual([]);
    // Brain-managed accounts keep their own rule: a new brain revision runs after a non-death end.
    const brainNext=missionSignature({...job,env:{BRAIN_ACTIVITY_ID:'gather:fishing-trout'}});
    expect(startable(['Rod'],false,new Map([['Rod',{at:100,reason:'died',revision:brain}]]),()=>Infinity,undefined,brainNext,()=>false,()=>true).start).toEqual([]);
    expect(startable(['Rod'],false,new Map([['Rod',{at:100,reason:'stopped after 1 runs',revision:brain}]]),()=>Infinity,undefined,brainNext,()=>false,()=>true).start).toEqual(['Rod']);
});

test('changed active missions defer by account even across host key or account case changes', () => {
    const active={accounts:['Ore','Bars'],revision:'old'};
    expect(overlappingRun([active],['ore'])).toBe(active);
    expect(overlappingRun([active],['Bars','New'])).toBe(active);
    expect(overlappingRun([active],['Other'])).toBeUndefined();
    // Until the active run exits the new job has no launch slot; then its
    // completed old revision permits exactly the one new bounded mission.
    const runs=[active], ended=new Map([['Ore',{at:100,reason:'done',revision:'old'}]]);
    expect(overlappingRun(runs,['Ore'])).toBeDefined();
    runs.pop();
    expect(overlappingRun(runs,['Ore'])).toBeUndefined();
    expect(startable(['Ore'],false,ended,()=>Infinity,undefined,'new').start).toEqual(['Ore']);
});

test('parseJob keeps single-account jobs as before and reads host jobs', () => {
    const one = parseJob({ account: 'Mightyrod', script: 's.ts', enabled: true });
    expect(one).toEqual({ key: 'Mightyrod', accounts: ['Mightyrod'], host: false, job: expect.anything() });
    const h = parseJob({ accounts: ['Pocketpython', 'Pocketrocket'], script: 'scripts/goldfarm.ts', host: true, enabled: true });
    expect(h).toEqual({ key: 'host:Pocketpython+Pocketrocket', accounts: ['Pocketpython', 'Pocketrocket'], host: true, job: expect.anything() });
});

test('parseJob refuses malformed host jobs', () => {
    expect(parseJob({ accounts: [], script: 's', host: true, enabled: true })).toEqual({ error: expect.stringMatching(/non-empty/) });
    expect(parseJob({ accounts: ['a', 'A'], script: 's', host: true, enabled: true })).toEqual({ error: 'account listed twice' });
    expect(parseJob({ accounts: ['a'], account: 'b', script: 's', host: true, enabled: true })).toEqual({ error: expect.stringMatching(/both/) });
    expect(parseJob({ accounts: ['a'], script: 's', enabled: true })).toEqual({ error: expect.stringMatching(/host/) });
    expect(parseJob({ accounts: ['bad/name'], script: 's', host: true, enabled: true })).toEqual({ error: expect.stringMatching(/bad account/) });
    expect(parseJob({ script: 's', enabled: true })).toEqual({ error: 'no account' });
});

test('a death ends an account for good; only confirmed done can repeat', () => {
    expect(endedForGood({ reason: 'died' }, true)).toBe(true);
    expect(endedForGood({ reason: 'died after 1 runs' }, true)).toBe(true);
    expect(endedForGood({ reason: 'done' }, true)).toBe(false);
    expect(endedForGood({ reason: 'done' }, false)).toBe(true);
    expect(endedForGood(undefined, false)).toBe(false);
});

test('startable leaves out dead and external accounts of a host job, per account', () => {
    const ended = new Map([['dead', { reason: 'died' }], ['fine', { reason: 'gave-up' }]]);
    const age = (a: string) => (a === 'ext' ? 5_000 : Infinity);
    const r = startable(['dead', 'fine', 'ext', 'new'], true, ended, age);
    expect(r.start).toEqual(['new']);
    expect(r.blocked).toEqual({ dead: 'ended: died', fine: 'ended: gave-up', ext: 'external (status fresh, not started by swarm)' });
});

test('an account entry without a script is a reservation, not a bad job', () => {
    expect(isReservation({ account: 'Main', script: '', enabled: false })).toBe(true);
    expect(isReservation({ account: 'Main', enabled: false } as any)).toBe(true);
    expect(isReservation({ account: 'Mightyrod', script: 's.ts', enabled: true })).toBe(false);
    expect(isReservation({ accounts: ['a'], script: '', host: true, enabled: true })).toBe(false);
});


test('progress failure stays blocked through repeated controller checks and a controller restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swarm-block-'));
    try {
        const file = join(dir, 'swarm-deaths.json');
        let logins = 0;
        const result = await supervise({
            run: async () => { logins++; return { stdout: 'RESULT fail Error: no ore progress for 220 ticks', exitCode: 1 }; },
            stopped: () => false, pause: async () => { throw new Error('must not retry'); }, maxRestarts: 20,
        });
        expect(result).toEqual({ reason: 'blocked', runs: 1 });
        persistEnded(file, new Map([['Ore', { at: 123, reason: `${result.reason} after ${result.runs} runs` }],
            ['Dead', { at: 122, reason: 'died' }], ['Spent', { at: 124, reason: 'gave-up after 21 runs' }], ['Success', { at: 125, reason: 'done' }]]));
        const restarted = loadEnded(file);
        expect(restarted.get('Success')).toEqual({at:125,reason:'done'});
        for (let i = 0; i < 5; i++) {
            const next = startable(['ore', 'Dead', 'Spent', 'Success'], true, restarted, () => Infinity);
            expect(next.start).toEqual(['Success']);
            expect(next.blocked.ore).toContain('blocked');
            expect(next.blocked.Spent).toContain('gave-up');
        }
        expect(logins).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('current supervisor end records parse complete reasons, not ordinary log text', () => {
    expect(supervisorEndLine('SUPERVISE end gave-up after 21 runs')).toBe('gave-up after 21 runs');
    expect(supervisorEndLine('SUPERVISE end blocked after 1 runs')).toBe('blocked after 1 runs');
    expect(supervisorEndLine('SUPERVISE run 1: RESULT fail no progress')).toBeUndefined();
});

test('capacity counts fresh external LIVE accounts outside the plan once, excluding ours and invalid evidence', () => {
    const now=100_000, live='rs-sdk-demo.fly.dev';
    const row=(name:string,server=live,at=now-1,result='')=>({name,server,at,result});
    const rows=[row('Unlisted'),row('unlisted'),row('Managed'),row('Practice','localhost:8888'),
        row('Unknown',''),row('Other','example.org'),row('Future',live,now+1),
        row('Stale',live,now-30_000),row('Ended',live,now-1,'ok done'),row('Failure',live,now-1,'fail'),
        row('bad/name'),row('NoTime',live,NaN)];
    expect(activeExternalLive(rows,['managed'],now)).toEqual(['Unlisted']);
});
test('pending startup reserve counts host accounts once and expires at30seconds', () => {
    const now=100_000;
    expect(pendingStartupCount([{started:now-1,accounts:['A','B']},{started:now-2,accounts:['a']},
        {started:now-30_000,accounts:['Old']},{started:now+1,accounts:['Future']}],now)).toBe(2);
});
test('a host or orchestrate job reserves one startup heap; separate bots reserve one each', () => {
    const job={account:'A',script:'scripts/x.ts',enabled:true,repeat:false} as Job;
    expect(startReserve({host:true,job},3)).toBe(1);
    expect(startReserve({host:false,job:{...job,orchestrate:true}},8)).toBe(1);
    expect(startReserve({host:false,job},2)).toBe(2);
});
test('admission reserves pending heaps and a new account before enforcing the free-memory floor', () => {
    const base={running:3,external:0,starting:1,pending:0,freeGB:8+START_BUDGET_GB*2.5,minFreeGB:8,maxBots:6};
    expect(admissionDecision(base).allowed).toBe(true);
    expect(admissionDecision({...base,running:4,pending:1}).projectedFreeGB).toBeCloseTo(8+START_BUDGET_GB*0.5,6);
    expect(admissionDecision({...base,running:4,pending:1}).allowed).toBe(true);
    const third=admissionDecision({...base,running:5,pending:2});
    expect(third.reason).toBe('memory');expect(third.projectedFreeGB).toBeCloseTo(8-START_BUDGET_GB*0.5,6);
    expect(admissionDecision({...base,running:5,external:1}).reason).toBe('maxBots');
    expect(admissionDecision({...base,freeGB:FREE_FLOOR_GB+START_BUDGET_GB,minFreeGB:0}).allowed).toBe(true);
    expect(admissionDecision({...base,freeGB:FREE_FLOOR_GB+START_BUDGET_GB*0.9,minFreeGB:0}).reason).toBe('memory');
    expect(admissionDecision({...base,starting:3,freeGB:8+START_BUDGET_GB*2.5}).reason).toBe('memory');
    expect(admissionDecision({...base,freeGB:NaN}).allowed).toBe(false);
});

test('an open recovery gets the bot slot that frees at a full fleet, before a waiting planner job', async () => {
    const { recoverySlot, recoverySlotReserve, recoveryLeaseHeld, admitRecovery, RECOVERY_SLOT_HOLD_MS, RECOVERY_LEASE_MAX_MS } = await import('../packages/fleet/src/swarm');
    const cap = { external: 0, pending: 0, freeGB: 64, minFreeGB: 0, maxBots: 25 };
    let slot = { until: 0 } as ReturnType<typeof recoverySlot>, now = 1_000_000;
    // The admission of one account of a job, as the controller's tick calls it.
    const job = (account: string, running: number, freeGB = cap.freeGB) => admissionDecision({ ...cap, freeGB, running,
        starting: 1 + recoverySlotReserve(slot, { recovering: false, accounts: [account], now }), startingReserve: 1 });
    const recovery = (running: number, freeGB = cap.freeGB) => admitRecovery({ account: 'Rod', active: [], ...cap, freeGB, running }, () => {});
    // The fleet is full and a planner job waits.
    expect(job('Planner', 25).reason).toBe('maxBots');
    // A recovery request opens: the coordinator holds the repair lease. No slot is free, so each side waits.
    slot = recoverySlot(slot, { leaseHeld: true, started: [], now });
    expect(() => recovery(25)).toThrow('recovery admission waiting: maxBots');
    // One bot ends. The planner job does not get the slot; the recovery does.
    now += 2000; slot = recoverySlot(slot, { leaseHeld: true, started: [], now });
    expect(job('Planner', 24).reason).toBe('maxBots');
    expect(() => recovery(24)).not.toThrow();
    // The cleanup child counts in the running bots: it uses the slot, and nothing more is held.
    now += 2000; slot = recoverySlot(slot, { leaseHeld: true, recovering: 'Rod', started: [], now });
    expect(recoverySlotReserve(slot, { recovering: true, accounts: ['Planner'], now })).toBe(0);
    // The child ends and the coordinator releases the lease. The job of the recovered account is not installed yet.
    now += 2000; slot = recoverySlot(slot, { leaseHeld: false, started: [], now });
    expect(job('Planner', 24).reason).toBe('maxBots');
    expect(job('rod', 24).allowed).toBe(true);
    // Its job starts: the hold ends and the fleet is full again.
    now += 2000; slot = recoverySlot(slot, { leaseHeld: false, started: ['Rod'], now });
    expect(slot.until).toBe(0);
    expect(job('Planner', 25).reason).toBe('maxBots');
    expect(job('Planner', 24).allowed).toBe(true);

    // A recovery whose job never starts keeps the slot for RECOVERY_SLOT_HOLD_MS after its last sign, no longer.
    slot = recoverySlot({ until: 0 }, { leaseHeld: false, recovering: 'Rod', started: [], now });
    slot = recoverySlot(slot, { leaseHeld: false, started: [], now: now + 2000 });
    expect(recoverySlotReserve(slot, { recovering: false, accounts: ['Planner'], now: now + RECOVERY_SLOT_HOLD_MS - 1 })).toBe(1);
    expect(recoverySlotReserve(slot, { recovering: false, accounts: ['Planner'], now: now + RECOVERY_SLOT_HOLD_MS })).toBe(0);
    expect(recoverySlot(slot, { leaseHeld: false, started: [], now: now + RECOVERY_SLOT_HOLD_MS })).toEqual({ until: 0 });
    // The next recovery opens its lease while the job of the one before starts: the hold stays, for the new request.
    slot = recoverySlot({ until: now + 1, account: 'Rod' }, { leaseHeld: true, started: ['Rod'], now });
    expect(slot).toEqual({ until: now + RECOVERY_SLOT_HOLD_MS });
    expect(job('Planner', 24).reason).toBe('maxBots');

    // The held slot changes the bot count only. A memory refusal stays a memory refusal, for the job and the recovery.
    slot = recoverySlot({ until: 0 }, { leaseHeld: true, started: [], now });
    const held = job('Planner', 10, FREE_FLOOR_GB + START_BUDGET_GB), free = admissionDecision({ ...cap, freeGB: FREE_FLOOR_GB + START_BUDGET_GB, running: 10, starting: 1, startingReserve: 1 });
    expect(held.allowed).toBe(true); expect(held.projectedFreeGB).toBe(free.projectedFreeGB);
    expect(job('Planner', 10, FREE_FLOOR_GB + START_BUDGET_GB * 0.9).reason).toBe('memory');
    expect(() => recovery(24, FREE_FLOOR_GB + START_BUDGET_GB * 0.9)).toThrow('recovery admission waiting: memory');

    // The lease counts while its file is younger than RECOVERY_LEASE_MAX_MS: a lease that a dead process left holds no slot.
    const dir = mkdtempSync(join(tmpdir(), 'recovery-lease-')), lease = join(dir, 'swarm-repair.json.lease');
    expect(recoveryLeaseHeld(lease, Date.now())).toBe(false);
    writeFileSync(lease, '{}');
    const written = statSync(lease).mtimeMs;
    expect(recoveryLeaseHeld(lease, written + RECOVERY_LEASE_MAX_MS - 1)).toBe(true);
    expect(recoveryLeaseHeld(lease, written + RECOVERY_LEASE_MAX_MS)).toBe(false);
});

test('own successful completed run bypasses fresh-status wait only for its old session epoch', () => {
    const ended=new Map([['Moneyshot',{at:10_000,reason:'done after 1 runs'}]]);
    expect(startable(['moneyshot'],true,ended,()=>1,()=>9_000).start).toEqual(['moneyshot']);
    expect(startable(['Moneyshot'],true,ended,()=>1,()=>10_000).start).toEqual(['Moneyshot']);
    expect(startable(['Moneyshot'],true,ended,()=>1,()=>10_001).blocked.Moneyshot).toContain('external');
    expect(startable(['Moneyshot'],true,ended,()=>1).blocked.Moneyshot).toContain('external');
    expect(startable(['Moneyshot'],true,ended,()=>1,()=>undefined).blocked.Moneyshot).toContain('external');
    expect(startable(['Moneyshot'],true,ended,()=>1,()=>NaN).blocked.Moneyshot).toContain('external');
    expect(startable(['Moneyshot'],false,ended,()=>1,()=>9_000).blocked.Moneyshot).toContain('ended: done');
});
test('stopped, failed, and unknown ends remain paused even before the fresh manual-session guard', () => {
    for(const reason of ['stopped after 1 runs','exit 1','fail','done unexpectedly']) {
        const ended=new Map([['Moneyshot',{at:10_000,reason}]]);
        expect(startable(['Moneyshot'],true,ended,()=>1,()=>9_000).blocked.Moneyshot).toBe(`ended: ${reason}`);
    }
    expect(startable(['Moneyshot'],true,new Map([['Moneyshot',{reason:'done'}]]),()=>1,()=>9_000).blocked.Moneyshot).toContain('external');
});

test('new live owned payout recipient wakes banker without joining cargo whitelist', () => {
    const now = 200000, near = { x: 2654, z: 3283, radius: 25 };
    const sword = { name: 'Swordinhand', server: 'rs-sdk-demo.fly.dev', at: now, result: '', pos: { x: 2654, z: 3283, level: 0 }, inventory: [{ name: 'Trout', count: 2 }] };
    const owned = new Set(['bigpackage', 'swordinhand']);
    const request = { items: [{ name: 'Trout', count: 7 }, { name: 'Bronze sword', count: 1 }, { name: 'Wooden shield', count: 1 }] };
    const check = (names: string[], location: typeof near | undefined) => names.some(name => hasPayout(name, sword, request, now, now, location));
    expect(ownedPayoutWaiting([sword], near, owned, check, now)).toBe(true);
    // The previous gate passed only Bigpackage into hasPayout, which cannot match Sword's exact identity.
    expect(check(['Bigpackage'], near)).toBe(false);
});
test('payout wake rejects foreign/far/stale/malformed/offline recipients and working food alone', () => {
    const now = 200000, near = { x: 2654, z: 3283, radius: 25 }, owned = new Set(['swordinhand']);
    const base = { name: 'Swordinhand', server: 'rs-sdk-demo.fly.dev', at: now, result: '', pos: { x: 2654, z: 3283, level: 0 }, inventory: [{ name: 'Trout', count: 2 }] };
    const valid = { items: [{ name: 'Trout', count: 7 }] };
    const wakes = (status: any, request: any = valid, requestAt = now, owners = owned) => ownedPayoutWaiting([status], near, owners,
        (names, location) => names.some(name => hasPayout(name, status, request, requestAt, now, location)), now);
    expect(wakes({ ...base, name: 'Stranger' })).toBe(false);
    expect(wakes(base, valid, now, new Set())).toBe(false);
    expect(wakes({ ...base, pos: { x: 2727, z: 3492, level: 0 } })).toBe(false);
    expect(wakes({ ...base, at: now - 30000 })).toBe(false);
    expect(wakes({ ...base, result: 'ok done' })).toBe(false);
    expect(wakes({ ...base, server: 'localhost:8888' })).toBe(false);
    expect(wakes(base, valid, now - 180001)).toBe(false);
    expect(wakes(base, { items: [{ name: 'Trout', count: -1 }] })).toBe(false);
    expect(wakes(base, null)).toBe(false); // actual working food without a request cannot wake
    expect(ownedPayoutWaiting([base], undefined, owned, (names, location) => names.some(name => hasPayout(name, base, valid, now, now, location)), now)).toBe(false);
});

test('either configured cook and retained courier notes keep a hungry farm supplied',()=>{
    const now=100000,owned=new Set(['farm','first','second','courier']);
    const job:Job={account:'Courier',script:'scripts/aio-logistics.ts',args:['food-courier'],enabled:true,whenFoodLowFrom:['Farm'],foodSourceAccounts:['First','Second'],sourceFoodMinimum:1};
    const farm={name:'Farm',server:'rs-sdk-demo.fly.dev',at:now,result:'',bankAt:now-1,bank:[],inventory:[]};
    const second={name:'Second',server:'rs-sdk-demo.fly.dev',at:now,result:'',bankAt:now-1,bank:[{id:333,count:170}]};
    expect(foodSupplyDemand(job,[farm,second],owned,now)).toBe(true);
    expect(foodSupplyDemand(job,[farm,{...second,result:'fail stopped'}],owned,now)).toBe(false);
    const courier={name:'Courier',server:'rs-sdk-demo.fly.dev',at:now-60000,result:'ok done',pos:{x:2653,z:3283,level:0},inventory:[{id:334,count:115}]};
    expect(foodSupplyDemand(job,[farm,courier],owned,now)).toBe(true);
    for(const patch of [{pos:{x:3222,z:3218,level:0}},{inventory:[{id:333,count:115}]},{server:'localhost:8888'},{at:now+1},{name:'Foreign'}])
        expect(foodSupplyDemand(job,[farm,{...courier,...patch}],owned,now)).toBe(false);
    expect(foodSupplyDemand({...job,foodSourceAccounts:['Second','Foreign']},[farm,second,courier],owned,now)).toBe(false);
});

test('the older logout that start admission takes past a dead socket failure is never a repair proof',()=>{
    const base=mkdtempSync(join(tmpdir(),'swarm-fallback-')),root=join(base,'.practice/session-lifecycle');
    try{
        const old=loggedOut(root,'Rod'),dead=()=>false,later=Date.now()+201_000;
        beginSessionAttempt({account:'Rod',server:LIVE},{root,owner}).record('connect-failed','[object WebSocket] http=[]');
        const ref=liveLogoutRef('Rod',base,false,later,dead);
        expect(ref).toEqual({kind:'producer',attemptId:old.attemptId});
        expect(currentLogout({account:'Rod',server:LIVE,proof:ref},lifecycleProofs(root))).toEqual({ok:false,reason:'logout proof superseded by a newer attempt'});
        // A repair reads with required=true: it refuses before the coordinator parks an assignment on a proof the controller rejects.
        expect(()=>liveLogoutRef('Rod',base,true,later,dead)).toThrow('account logout is not confirmed');
    }finally{rmSync(base,{recursive:true,force:true});}
});

test('repair re-reads exact producer proof: new intent, late old callback, unknown cleanup and missing proof refuse',()=>{
    const root=mkdtempSync(join(tmpdir(),'swarm-proof-'));
    try{
        const proofs=lifecycleProofs(root),fail=()=>new Map([['Rod',{at:100,reason:'died after 1 runs',revision:rev('scripts/aio-fighter.ts')}]]);
        const req=(attemptId:string)=>({account:'Rod',endedAt:100,server:LIVE,proof:{kind:'producer',attemptId}});
        expect(applyEndRepair(req('x'),fail(),[],proofs).reason).toBe('no producer logout proof');
        const old=loggedOut(root,'Rod');
        // A new pre-START connection supersedes the old logout before any status exists.
        const fresh=beginSessionAttempt({account:'Rod',server:LIVE},{root,owner});
        expect(applyEndRepair(req(old.attemptId),fail(),[],proofs).reason).toBe('logout proof superseded by a newer attempt');
        expect(applyEndRepair(req(fresh.attemptId),fail(),[],proofs).reason).toMatch(/^logout not confirmed: connection attempt before START/);
        fresh.record('connected');fresh.record('logout','timeout');
        expect(applyEndRepair(req(fresh.attemptId),fail(),[],proofs).reason).toBe('logout not confirmed: logout timeout without an observed end');
        fresh.record('ended','disconnected');
        expect(applyEndRepair(req(fresh.attemptId),fail(),[],proofs).reason).toBe('logout not confirmed: ended disconnected');
        // A late callback cannot rewrite a recorded end or move the latest pointer back.
        expect(fresh.record('ended','logged-out')).toBe(false);old.record('closed');
        expect(applyEndRepair(req(old.attemptId),fail(),[],proofs).reason).toBe('logout proof superseded by a newer attempt');
        const last=loggedOut(root,'Rod'),ended=fail(),holds:ScriptHold[]=[];
        expect(applyEndRepair(req(last.attemptId),ended,[],proofs,holds)).toEqual({changed:true,reason:`repaired failure cleared (producer ${last.attemptId})`});
        expect(ended.size).toBe(0);expect(holds.map(h=>[h.account,h.script,h.at])).toEqual([['Rod','scripts/aio-fighter.ts',100]]);
        expect(applyEndRepair({account:'Rod',endedAt:100,server:LIVE},fail(),[],proofs).reason).toBe('missing logout proof');
        expect(applyEndRepair(req(last.attemptId),new Map([['Rod',{at:100,reason:'died'}]]),[],proofs).reason).toBe('failed script unknown; hold cannot be kept');
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('crossed account/server, practice identity, competing owner, malformed persistence and stop files cannot release a block',()=>{
    const root=mkdtempSync(join(tmpdir(),'swarm-cross-'));
    try{
        const proofs=lifecycleProofs(root),fail=()=>new Map([['Rod',{at:100,reason:'died',revision:rev('scripts/fight.ts')}]]);
        const other=loggedOut(root,'Other'),practice=loggedOut(root,'Rod','localhost:8888');
        expect(applyEndRepair({account:'Rod',endedAt:100,server:LIVE,proof:{kind:'producer',attemptId:other.attemptId}},fail(),[],proofs).reason).toBe('no producer logout proof');
        expect(applyEndRepair({account:'Rod',endedAt:100,server:'localhost:8888',proof:{kind:'producer',attemptId:practice.attemptId}},fail(),[],proofs).reason).toBe('repair server is not the live server');
        const live=loggedOut(root,'Rod'),req={account:'Rod',endedAt:100,server:LIVE,proof:{kind:'producer',attemptId:live.attemptId}};
        expect(applyEndRepair(req,fail(),['rod'],proofs).reason).toBe('account still active');
        // A status showing a session after the logout, outside the receipts (or another attempt), refuses.
        const loggedAt=(readLogoutProof('Rod',LIVE,{root}) as any).loggedOutAt;
        const withStatus=(st:any):RepairProofs=>({...proofs,status:()=>st});
        expect(applyEndRepair(req,fail(),[],withStatus({server:LIVE,started:loggedAt+1})).reason).toBe('status shows a session the logout proof does not cover');
        expect(applyEndRepair(req,fail(),[],withStatus({server:LIVE,sessionAttemptId:'other'})).reason).toBe('status shows a session the logout proof does not cover');
        expect(applyEndRepair(req,fail(),[],{...proofs,status:()=>{throw Error('bad json');}}).reason).toBe('status unreadable');
        expect(applyEndRepair(req,fail(),[],withStatus({server:LIVE,started:loggedAt-5,sessionAttemptId:live.attemptId})).changed).toBe(true);
        // A crossed receipt behind the pointer is invalid, not proof.
        const dir=join(root,'live','rs-sdk-demo.fly.dev','rod');
        const file=join(dir,'attempts',`${live.attemptId}.json`),raw=readFileSync(file,'utf8');
        writeFileSync(file,raw.replace('"account":"Rod"','"account":"Other"'));
        expect(applyEndRepair(req,fail(),[],proofs).reason).toBe('invalid logout proof: latest attempt identity mismatch');
        writeFileSync(file,'{');expect(applyEndRepair(req,fail(),[],proofs).reason).toBe('invalid logout proof: latest attempt missing or malformed');
        writeFileSync(file,raw);writeFileSync(join(dir,'latest.json'),'{');
        expect(applyEndRepair(req,fail(),[],proofs).reason).toBe('invalid logout proof: malformed latest pointer');
        rmSync(join(dir,'latest.json'));expect(applyEndRepair(req,fail(),[],proofs).reason).toBe('invalid logout proof: attempts without a latest pointer');
        // A real repair still leaves an operator stop in force.
        const fixed=loggedOut(root,'Rod'),ended=fail();
        expect(applyEndRepair({...req,proof:{kind:'producer',attemptId:fixed.attemptId}},ended,[],proofs).changed).toBe(true);
        expect(startable(['Rod'],false,ended,()=>Infinity,undefined,'m',()=>true).blocked.Rod).toBe('paused: stop file');
        // The default reader is identity-bound too: an invalid name is refused before any file read.
        expect(currentLogout({account:'../x',server:LIVE,proof:{kind:'producer',attemptId:'a'}},defaultRepairProofs)).toEqual({ok:false,reason:'invalid logout proof: invalid identity'});
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('old combat stays held after a fishing transition until same-script post-failure qualification',()=>{
    const root=mkdtempSync(join(tmpdir(),'swarm-hold-'));
    try{
        const proofs=lifecycleProofs(root),holdsFile=join(root,'holds.json');
        const ended=new Map([['Rod',{at:100,reason:'died after 1 runs',revision:rev('scripts/aio-fighter.ts')}]]),holds:ScriptHold[]=[];
        // Before repair the account-level failure blocks every role.
        expect(holdCandidates(startable(['Rod'],false,ended,()=>Infinity),'scripts/aio-skiller.ts',holds).start).toEqual([]);
        const first=loggedOut(root,'Rod');
        expect(applyEndRepair({account:'Rod',endedAt:100,server:LIVE,proof:{kind:'producer',attemptId:first.attemptId}},ended,[],proofs,holds).changed).toBe(true);
        persistHolds(holdsFile,holds);const loaded=loadHolds(holdsFile);
        // Valid finite role transfer: fishing may start; the old combat script may not.
        expect(holdCandidates(startable(['Rod'],false,ended,()=>Infinity),'scripts/aio-skiller.ts',loaded).start).toEqual(['Rod']);
        expect(holdCandidates(startable(['Rod'],false,ended,()=>Infinity),'./scripts\\aio-fighter.ts',loaded).blocked.Rod).toMatch(/^held: failed scripts\/aio-fighter.ts/);
        // A later fishing success and account-level end deletion do not unban combat.
        ended.set('Rod',{at:300,reason:'done',revision:rev('scripts/aio-skiller.ts')});ended.delete('Rod');
        expect(holdCandidates(startable(['Rod'],false,ended,()=>Infinity),'scripts/aio-fighter.ts',loaded).start).toEqual([]);
        const receiptPath=join(root,'qualify.json'),write=(r:object)=>{writeFileSync(receiptPath,JSON.stringify(r));return createHash('sha256').update(readFileSync(receiptPath)).digest('hex');};
        const latest=()=>{const p=readLogoutProof('Rod',LIVE,{root});return 'attemptId' in p?p.attemptId:'none';};
        const good=()=>({ok:true,script:'scripts/aio-fighter.ts',account:'rod',at:500,attemptId:latest()});
        const q=(sha:string,at=500)=>({kind:'script-qualified',account:'Rod',script:'scripts/aio-fighter.ts',holdAt:100,server:LIVE,
            proof:{kind:'producer',attemptId:latest()},qualification:{receiptPath,receiptSha256:sha,at}});
        expect(applyScriptQualification(q(write({...good(),script:'scripts/aio-skiller.ts'})),loaded,[],proofs).changed).toBe(false);
        expect(applyScriptQualification(q(write({...good(),at:50}),50),loaded,[],proofs).reason).toBe('qualification is not newer than the failure');
        expect(applyScriptQualification(q(write({...good(),ok:false})),loaded,[],proofs).changed).toBe(false);
        // A practice or other-session success is not bound to the live producer logout.
        expect(applyScriptQualification(q(write({...good(),attemptId:'1793249737408-0000000001-0000000001'})),loaded,[],proofs).reason).toBe('qualification is not bound to the current producer logout');
        const sha=write(good());writeFileSync(receiptPath,JSON.stringify({...good(),extra:1}));
        expect(applyScriptQualification(q(sha),loaded,[],proofs).reason).toBe('qualification receipt hash changed');
        const valid=write(good());
        expect(applyScriptQualification(q(valid),loaded,['ROD'],proofs).reason).toBe('account still active');
        beginSessionAttempt({account:'Rod',server:LIVE},{root,owner});
        expect(applyScriptQualification(q(valid),loaded,[],proofs).changed).toBe(false);
        loggedOut(root,'Rod');
        expect(applyScriptQualification(q(valid),loaded,[],proofs).reason).toBe('qualification is not bound to the current producer logout');
        expect(applyScriptQualification(q(write(good())),loaded,[],proofs).reason).toBe('script qualification unsupported: caller receipt has no producer-bound work result');
        expect(loaded[0]!.qualified).toBeUndefined();
        expect(holdCandidates({start:['Rod'],blocked:{}},'scripts/aio-fighter.ts',loaded).start).toEqual([]);
        for(const bad of ['{','{}','[{"account":"Rod"}]']){writeFileSync(holdsFile,bad);expect(()=>loadHolds(holdsFile)).toThrow();}
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('persisted unsupported qualification fields never close a failed-script hold',()=>{
 const root=mkdtempSync(join(tmpdir(),'unsupported-hold-')),file=join(root,'holds.json');
 try{for(const script of ['scripts/aio-fighter.ts','.\\Scripts\\Aio-Fighter.ts'])for(const qualified of [true,{}, {at:500,receiptPath:'caller.json',receiptSha256:'a'.repeat(64),recordedAt:501}]){
  writeFileSync(file,JSON.stringify([{account:'Rod',script,at:100,reason:'blocked',heldAt:101,qualified}]));
  const holds=loadHolds(file);
  expect(holdCandidates({start:['Rod'],blocked:{}},'scripts/aio-fighter.ts',holds).start).toEqual([]);
  expect(holdCandidates({start:['Rod'],blocked:{}},'scripts/aio-skiller.ts',holds).start).toEqual(['Rod']);
 }}finally{rmSync(root,{recursive:true,force:true});}
});

test('anonymous legacy logs cannot qualify logout even with exact hashes and matching adjacent status',()=>{
    const root=mkdtempSync(join(tmpdir(),'swarm-legacy-'));
    try{
        const proofs=lifecycleProofs(root),statusPath=join(root,'status.json'),logPath=join(root,'worker.log');
        writeFileSync(statusPath,JSON.stringify({name:'Rod',server:LIVE,at:1793158560221,result:'ok'}));
        const legacyLog='START 1 2 0\nLOGOUT_PROBE_END {}\nLOGOUT logged-out\nRESULT ok x\n';writeFileSync(logPath,legacyLog);
        const sha=(p:string)=>createHash('sha256').update(readFileSync(p)).digest('hex');
        const claim={kind:'legacy-logout',account:'Rod',server:LIVE,statusPath,statusSha256:sha(statusPath),statusAt:1793158560221,logPath,logSha256:sha(logPath)};
        const fail=()=>new Map([['Rod',{at:100,reason:'blocked after 1 runs',revision:rev('scripts/aio-fighter.ts')}]]);
        const req=(proof:object)=>({account:'Rod',endedAt:100,server:LIVE,proof});
        expect(applyEndRepair(req(claim),fail(),[],proofs).reason).toBe('legacy proof refused: anonymous legacy log has no independent account/server/session attribution');
        expect(applyEndRepair(req({...claim,account:'Other'}),fail(),[],proofs).reason).toBe('legacy proof identity mismatch');
        expect(applyEndRepair(req({...claim,statusAt:1}),fail(),[],proofs).reason).toBe('legacy proof refused: legacy status identity mismatch');
        // Timeout or RESULT-only text is never a legacy logout.
        const timeout=join(root,'timeout.log');writeFileSync(timeout,'START 1 2 0\nLOGOUT timeout\nRESULT ok x\n');
        expect(applyEndRepair(req({...claim,logPath:timeout,logSha256:sha(timeout)}),fail(),[],proofs).reason).toMatch(/^legacy proof refused: legacy log lacks/);
        writeFileSync(logPath,'START 1 2 0\nLOGOUT logged-out\nRESULT ok y\n');
        expect(applyEndRepair(req(claim),fail(),[],proofs).reason).toBe('legacy proof refused: legacy evidence hash changed');
        writeFileSync(logPath,legacyLog);
        // Any newer producer intent, even a pre-START partial connection, overrides legacy evidence.
        beginSessionAttempt({account:'Rod',server:LIVE},{root,owner});
        expect(applyEndRepair(req(claim),fail(),[],proofs).reason).toBe('legacy proof refused: producer evidence exists: held');
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('a refused job starts again only when it changes; a gave-up job stays held', async () => {
    const { startable } = await import('../packages/fleet/src/swarm');
    const refused = new Map([['Fisher', { reason: 'refused after 1 runs', revision: 'shark-at-varrock' }]]);
    expect(startable(['Fisher'], false, refused, () => Infinity, undefined, 'shark-at-varrock', () => false).start).toEqual([]);
    expect(startable(['Fisher'], false, refused, () => Infinity, undefined, 'shark-walks', () => false).start).toEqual(['Fisher']);
    const gaveUp = new Map([['Fisher', { reason: 'gave-up after 1 runs', revision: 'a' }]]);
    expect(startable(['Fisher'], false, gaveUp, () => Infinity, undefined, 'b', () => false).start).toEqual([]);
});

test('an end from before producer receipts clears with a settled live status, not a fresh or unfinished one', async () => {
    const { applyEndRepair } = await import('../packages/fleet/src/swarm');
    const LIVE_SRV = 'rs-sdk-demo.fly.dev', now = 10_000_000;
    const ended = () => new Map([['Thief', { at: 100, reason: 'gave-up after 1 runs', revision: '["scripts/aio-skiller.ts"]' }]]);
    const proofs = (st: any) => ({ readProof: () => ({ state: 'none' }) as any, verifyLegacy: () => ({ state: 'refused', reason: 'x' }) as any, now: () => now, status: () => st });
    const req = { account: 'Thief', endedAt: 100, server: LIVE_SRV, proof: { kind: 'settled-status' } };
    expect(applyEndRepair(req, ended(), [], proofs({ server: LIVE_SRV, result: 'fail gate', at: now - 16 * 60_000 })).changed).toBe(true);
    expect(applyEndRepair(req, ended(), [], proofs({ server: LIVE_SRV, result: 'fail gate', at: now - 60_000 })).reason).toBe('status changed in the last 15 minutes');
    expect(applyEndRepair(req, ended(), [], proofs({ server: LIVE_SRV, result: '', at: now - 16 * 60_000 })).reason).toBe('status shows no finished session');
});

test('a host job passes its script arguments to every hosted bot', async () => {
    const { supervisorCommand } = await import('../packages/fleet/src/swarm');
    const { parseHostArgs } = await import('../packages/core/src/host');
    const cmd = supervisorCommand({ key: 'host:A+B', accounts: ['A', 'B'], host: true, job: { accounts: ['A', 'B'], script: 'scripts/aio-skiller.ts', args: ['agility', 'order', 'gnome', '40'], host: true } as any }, ['A', 'B']);
    expect(cmd.slice(-8)).toEqual(['--arg', 'agility', '--arg', 'order', '--arg', 'gnome', '--arg', '40']);
    expect(parseHostArgs(['scripts/aio-skiller.ts', 'A', 'B', '--stagger-ms', '2000', '--arg', 'agility', '--arg', 'order', '--arg', 'gnome', '--arg', '40'])).toMatchObject({ names: ['A', 'B'], args: ['agility', 'order', 'gnome', '40'], stagger: 2000 });
});

test('a host job gives each account its own env, for the accounts it starts', async () => {
    const { supervisorCommand, parseJob, missionSignature } = await import('../packages/fleet/src/swarm');
    const job: Job = { accounts: ['A', 'B', 'C'], host: true, script: 'scripts/chain.ts', args: ['scripts/generated/thieving60.ts TARGET=55 CAP=3000', 'scripts/goldfarm.ts'], env: { ROUNDS: '1' }, envByAccount: { A: { KNIGHT_SPOT: '2670,3306' }, C: { KNIGHT_SPOT: '2653,3302', TICKS: '9000' } }, enabled: true };
    const p = parseJob(job); if ('error' in p) throw Error(p.error);
    expect(supervisorCommand(p, ['A', 'C'])).toEqual(['bun', 'packages/practice/src/supervise-host.ts', 'scripts/chain.ts', '20', 'A', 'C',
        '--arg', 'scripts/generated/thieving60.ts TARGET=55 CAP=3000', '--arg', 'scripts/goldfarm.ts', '--env', 'A', 'KNIGHT_SPOT=2670,3306', '--env', 'C', 'KNIGHT_SPOT=2653,3302', '--env', 'C', 'TICKS=9000']);
    expect(parseJob({ ...job, envByAccount: { Z: { K: '1' } } })).toEqual({ error: 'envByAccount names Z, which is not in "accounts"' });
    expect(parseJob({ ...job, envByAccount: { A: { K: 1 } } as any })).toEqual({ error: 'envByAccount for A must map KEY to a string' });
    expect(parseJob({ account: 'A', script: 'scripts/goldfarm.ts', enabled: true, envByAccount: { A: { K: '1' } } })).toEqual({ error: '"envByAccount" needs "host": true' });
    const base = missionSignature({ ...job, envByAccount: undefined });
    expect(base).toBe(missionSignature({ ...job, envByAccount: {} }));
    expect(missionSignature(job)).not.toBe(base);
    expect(missionSignature({ ...job, envByAccount: { ...job.envByAccount, A: { KNIGHT_SPOT: '2671,3313' } } })).not.toBe(missionSignature(job));
});

test('a repaired gave-up or blocked end leaves no script hold; a death does', () => {
    const proofs: any = { readProof: () => ({ state: 'confirmed', account: 'Rod', server: 'rs-sdk-demo.fly.dev', domain: 'live', attemptId: 'a1', loggedOutAt: 50, ownerRun: null, receiptSha256: 'x' } as any), verifyLegacy: () => ({ state: 'refused' } as any), now: () => 1000 };
    for (const [reason, held] of [['gave-up after 1 runs', 0], ['blocked after 1 runs', 0], ['died after 1 runs', 1]] as const) {
        const ended = new Map([['Rod', { at: 100, reason, revision: JSON.stringify(['scripts/quest-chain.ts']) }]]), holds: ScriptHold[] = [];
        expect(applyEndRepair({ account: 'Rod', endedAt: 100, server: 'rs-sdk-demo.fly.dev', proof: { kind: 'producer', attemptId: 'a1' } }, ended, [], proofs, holds).changed).toBe(true);
        expect(holds.length).toBe(held);
    }
});
test('a held session whose owner pid is gone gets an end record; live, busy or already ended accounts do not', async () => {
    const { orphanedSessionEnds } = await import('../packages/fleet/src/swarm');
    const held = (a: string) => ({ state: 'held' as const, account: a, server: 's', domain: 'live' as const, attemptId: 'id-' + a, reason: 'session active or outcome unknown' });
    const pids: Record<string, number> = { 'id-Dead': 11, 'id-Live': 12, 'id-Busy': 13, 'id-Ended': 14 };
    const ended = new Map([['ended', { at: 1, reason: 'exit 1' }]]);
    const out = orphanedSessionEnds(['Dead', 'dead', 'Live', 'Busy', 'Ended', 'Clean', 'NoPid'], ended, ['busy'],
        a => a === 'Clean' ? { state: 'confirmed', account: a, server: 's', domain: 'live', attemptId: 'x', loggedOutAt: 1, ownerRun: null, receiptSha256: '' } : held(a),
        (_a, id) => pids[id] ? { pid: pids[id]!, createdAt: 1, updatedAt: 2 } : undefined, pid => pid === 12);
    expect(out).toEqual([['Dead', 'exit orphaned: attempt id-Dead owner 11 gone']]);
});
test('an orphaned end clears once a logout after the orphaned attempt is confirmed and settled', async () => {
    const { resolvedOrphanEnds, ORPHAN_SETTLE_MS } = await import('../packages/fleet/src/swarm');
    const attempt = '1795587676565-0000010696-0000000001', now = 1_795_630_000_000;
    const orphan = { at: 1_795_599_982_000, reason: `exit orphaned: attempt ${attempt} owner 10696 gone` };
    const confirmed = (a: string, loggedOutAt: number, attemptId = '1795630349844-0000023704-0000000001') =>
        ({ state: 'confirmed' as const, account: a, server: 's', domain: 'live' as const, attemptId, loggedOutAt, ownerRun: null, receiptSha256: '' });
    const ended = new Map([
        ['KnightRider', orphan], ['Settling', orphan], ['Before', orphan], ['Held', orphan], ['Busy', orphan], ['haggis', orphan],
        ['Blocked', { at: 1, reason: 'blocked after 2 runs' }],
    ]);
    const proof = (a: string) => a === 'Settling' ? confirmed(a, now - ORPHAN_SETTLE_MS + 1)
        : a === 'Before' ? confirmed(a, Number(attempt.slice(0, 13)) - 1)
        : a === 'Held' ? { state: 'held' as const, account: a, server: 's', domain: 'live' as const, attemptId: attempt, reason: 'session active or outcome unknown' }
        : confirmed(a, now - ORPHAN_SETTLE_MS);
    // A logout confirmed after the orphaned attempt began and settled clears the end. A logout still settling, one from
    // before the attempt, a held proof, a busy account, a protected account and a non-orphan end stay.
    expect(resolvedOrphanEnds(ended, ['busy'], proof, now)).toEqual([{ account: 'KnightRider', reason: orphan.reason, confirmed: '1795630349844-0000023704-0000000001' }]);
    // An unreadable proof proves nothing.
    expect(resolvedOrphanEnds(new Map([['KnightRider', orphan]]), [], () => { throw Error('unreadable'); }, now)).toEqual([]);
});
test('a dropped session of an enabled live Ironman job gets no orphan end, and its orphan end clears, so the swarm starts the job again', async () => {
    const { orphanedSessionEnds, resolvedOrphanEnds, droppedSessionRetries, swarmStartAdmission } = await import('../packages/fleet/src/swarm');
    const live = 'scripts/ironman-live-run/live-runner.ts', attempt = '1797532883095-0000011076-0000000001';
    const job = (account: string, over: Partial<Job> = {}) => ({ key: account, accounts: [account], host: false, job: { account, script: live, enabled: true, ...over } as Job });
    const retries = droppedSessionRetries([job('IronKilt'), job('Paused', { enabled: false }), job('Standing', { standing: true }), job('Quester', { script: 'scripts/quest-chain.ts' })]);
    expect([...retries]).toEqual(['ironkilt']);
    const retriesDropped = (a: string) => retries.has(a.toLowerCase());
    const proof = (a: string, reason = 'ended disconnected') =>
        ({ state: 'held' as const, account: a, server: 's', domain: 'live' as const, attemptId: a === 'IronKilt' ? attempt : 'id-' + a, reason });
    const producer = () => ({ pid: 11076, createdAt: 1, updatedAt: 2 });
    // The scan runs while the start waits (memory floor, maxBots, stagger, drain): it records no end that holds the job.
    expect(orphanedSessionEnds(['IronKilt', 'Paused', 'Quester'], new Map(), [], a => proof(a), producer, () => false, () => null, retriesDropped))
        .toEqual([['Paused', 'exit orphaned: attempt id-Paused owner 11076 gone'], ['Quester', 'exit orphaned: attempt id-Quester owner 11076 gone']]);
    // An open session or an unknown end of the live job still gets an orphan end for the session recovery.
    expect(orphanedSessionEnds(['IronKilt'], new Map(), [], a => proof(a, 'session active or outcome unknown'), producer, () => false, () => null, retriesDropped))
        .toEqual([['IronKilt', `exit orphaned: attempt ${attempt} owner 11076 gone`]]);
    // The orphan end that the scan wrote before this repair clears on the same dropped attempt only.
    const orphan = { at: 1_797_546_095_302, reason: `exit orphaned: attempt ${attempt} owner 11076 gone` };
    const ended = new Map([['IronKilt', orphan], ['Quester', { at: 1, reason: 'exit orphaned: attempt id-Quester owner 11076 gone' }]]);
    expect(resolvedOrphanEnds(ended, [], a => proof(a), orphan.at + 1, retriesDropped))
        .toEqual([{ account: 'IronKilt', reason: orphan.reason, confirmed: attempt, dropped: true }]);
    expect(resolvedOrphanEnds(ended, [], a => ({ ...proof(a), attemptId: 'newer' }), orphan.at + 1, retriesDropped)).toEqual([]);
    expect(resolvedOrphanEnds(ended, ['ironkilt'], a => proof(a), orphan.at + 1, retriesDropped)).toEqual([]);
    expect(resolvedOrphanEnds(ended, [], a => proof(a), orphan.at + 1)).toEqual([]);
    // Only the start of a live Ironman job admits a dropped session.
    expect(swarmStartAdmission({ script: './scripts\\ironman-live-run\\live-runner.ts' })).toEqual({ dropped: true });
    expect(swarmStartAdmission({ script: 'scripts/quest-chain.ts' })).toEqual({ dropped: false });
});
// Live IronKilt: after the server dropped its session, a takeover login failed before any game socket. Its proof reads
// "connect failed without an observed end", so the dropped-session rule above does not see it.
test('dead pre-connect attempts above a settled session get no orphan end, and their orphan end clears', async () => {
    const { orphanedSessionEnds, resolvedOrphanEnds } = await import('../packages/fleet/src/swarm');
    const dropped = '1797566081194-0000024144-0000000001', failed = '1797574428902-0000022012-0000000001';
    const proof = (a: string) => ({ state: 'held' as const, account: a, server: 's', domain: 'live' as const, attemptId: failed, reason: 'connect failed without an observed end' });
    const producer = () => ({ pid: 22012, createdAt: 1, updatedAt: 2 });
    const retriesDropped = (a: string) => a === 'IronKilt';
    const belowOf: Record<string, { attemptId: string; createdAt: number; end: 'logged-out' | 'disconnected'; endedAt: number }> = {
        IronKilt: { attemptId: dropped, createdAt: 1, end: 'disconnected', endedAt: 2 },
        // A logout below admits any start, so the account needs no retrying job.
        Logged: { attemptId: dropped, createdAt: 1, end: 'logged-out', endedAt: 2 },
        // A dropped session below admits only a live Ironman start.
        Quester: { attemptId: dropped, createdAt: 1, end: 'disconnected', endedAt: 2 },
    };
    const settledBelow = (a: string) => belowOf[a] ?? null;
    expect(orphanedSessionEnds(['IronKilt', 'Logged', 'Quester', 'Sent'], new Map(), [], proof, producer, () => false, () => null, retriesDropped, settledBelow))
        .toEqual([['Quester', `exit orphaned: attempt ${failed} owner 22012 gone`], ['Sent', `exit orphaned: attempt ${failed} owner 22012 gone`]]);
    // Without the rule (the master behaviour), IronKilt gets an end that holds its job.
    expect(orphanedSessionEnds(['IronKilt'], new Map(), [], proof, producer, () => false, () => null, retriesDropped)).toHaveLength(1);
    // An orphan end that names the failed attempt or the dropped one clears; an older attempt's end does not.
    const at = 1_797_574_500_000;
    const ended = new Map([
        ['IronKilt', { at, reason: `exit orphaned: attempt ${failed} owner 22012 gone` }],
        ['Logged', { at, reason: `exit orphaned: attempt ${dropped} owner 24144 gone` }],
        ['Quester', { at, reason: `exit orphaned: attempt ${failed} owner 22012 gone` }],
    ]);
    expect(resolvedOrphanEnds(ended, [], proof, at + 1, retriesDropped, settledBelow)).toEqual([
        { account: 'IronKilt', reason: `exit orphaned: attempt ${failed} owner 22012 gone`, confirmed: dropped, dropped: true },
        { account: 'Logged', reason: `exit orphaned: attempt ${dropped} owner 24144 gone`, confirmed: dropped },
    ]);
    const older = new Map([['IronKilt', { at, reason: 'exit orphaned: attempt 1797500000000-0000000001-0000000001 owner 1 gone' }]]);
    expect(resolvedOrphanEnds(older, [], proof, at + 1, retriesDropped, settledBelow)).toEqual([]);
    expect(resolvedOrphanEnds(ended, ['ironkilt', 'logged'], proof, at + 1, retriesDropped, settledBelow)).toEqual([]);
});
test('reclaimable protected Iron Man sessions skip orphan ends and clear matching orphan ends', async () => {
    const { orphanedSessionEnds, resolvedOrphanEnds } = await import('../packages/fleet/src/swarm');
    const attempt = '1797905989303-0000019656-0000000001';
    const proof = (a: string) => ({
        state: 'held' as const,
        account: a,
        server: 'rs-sdk-demo.fly.dev',
        domain: 'live' as const,
        attemptId: attempt,
        reason: 'session active or outcome unknown',
    });
    const producer = () => ({ pid: 19656, createdAt: 1, updatedAt: 2 });
    const retriesDropped = (a: string) => a === 'MoreHaggis' || a === 'NotReclaimable';
    const reclaimable = (a: string) => (a === 'MoreHaggis' || a === 'DisabledIron') ? attempt : (a === 'WrongAttempt' ? 'other' : null);

    expect(orphanedSessionEnds(
        ['MoreHaggis', 'DisabledIron', 'NotReclaimable', 'WrongAttempt'],
        new Map(),
        [],
        proof,
        producer,
        () => false,
        () => null,
        retriesDropped,
        () => null,
        reclaimable,
    )).toEqual([
        ['DisabledIron', `exit orphaned: attempt ${attempt} owner 19656 gone`],
        ['NotReclaimable', `exit orphaned: attempt ${attempt} owner 19656 gone`],
        ['WrongAttempt', `exit orphaned: attempt ${attempt} owner 19656 gone`],
    ]);

    const at = 1_797_906_500_000;
    const ended = new Map([
        ['MoreHaggis', { at, reason: `exit orphaned: attempt ${attempt} owner 19656 gone` }],
        ['DisabledIron', { at, reason: `exit orphaned: attempt ${attempt} owner 19656 gone` }],
        ['NotReclaimable', { at, reason: `exit orphaned: attempt ${attempt} owner 19656 gone` }],
        ['WrongAttempt', { at, reason: `exit orphaned: attempt ${attempt} owner 19656 gone` }],
    ]);
    expect(resolvedOrphanEnds(ended, [], proof, at + 1, retriesDropped, () => null, reclaimable)).toEqual([
        { account: 'MoreHaggis', reason: `exit orphaned: attempt ${attempt} owner 19656 gone`, confirmed: attempt, dropped: true },
    ]);
    expect(resolvedOrphanEnds(ended, ['morehaggis'], proof, at + 1, retriesDropped, () => null, reclaimable)).toEqual([]);

    // A restart of the PC ends the run's supervisor too, so its end reads `exit unknown`. The next start takes the
    // session over, so the scan names no orphan and the end must not hold the job.
    const rebooted = new Map([...ended.keys()].map(a => [a, { at, reason: 'exit unknown' }] as const));
    expect(orphanedSessionEnds(['MoreHaggis'], rebooted, [], proof, producer, () => false, () => null, retriesDropped, () => null, reclaimable)).toEqual([]);
    expect(resolvedOrphanEnds(rebooted, [], proof, at + 1, retriesDropped, () => null, reclaimable)).toEqual([
        { account: 'MoreHaggis', reason: 'exit unknown', confirmed: attempt, dropped: true },
    ]);
    expect(resolvedOrphanEnds(new Map([['MoreHaggis', { at, reason: 'gave-up after 1 runs' }]]), [], proof, at + 1, retriesDropped, () => null, reclaimable)).toEqual([]);
});
test('a held session whose owner pid a later process holds gets an end record, from one read of the process table', async () => {
    const { orphanedSessionEnds } = await import('../packages/fleet/src/swarm');
    const held = (a: string) => ({ state: 'held' as const, account: a, server: 's', domain: 'live' as const, attemptId: 'id-' + a, reason: 'session active or outcome unknown' });
    const pids: Record<string, number> = { 'id-Reused': 21, 'id-Owner': 22, 'id-Unlisted': 23, 'id-Dead': 24, 'id-Ended': 25 };
    const producer = (_a: string, id: string) => ({ pid: pids[id]!, createdAt: 1_000_000, updatedAt: 1_000_500 });
    const ended = new Map([['Ended', { at: 1, reason: 'exit 1' }]]), answers = (pid: number) => pid !== 24, reads: number[][] = [];
    // 21 started after its receipt: a different process. 22 started before its receipt: the owner. 23 is not in the table.
    const starts = (asked: readonly number[]) => { reads.push([...asked]); return new Map([[21, 1_000_000 + PID_START_SLACK_MS + 1], [22, 999_960], [25, 2_000_000]]); };
    expect(orphanedSessionEnds(['Reused', 'Owner', 'Unlisted', 'Dead', 'Ended'], ended, [], held, producer, answers, starts))
        .toEqual([['Reused', 'exit orphaned: attempt id-Reused owner 21 gone'], ['Dead', 'exit orphaned: attempt id-Dead owner 24 gone']]);
    // One read, and only for the ids that answer a signal and whose end the scan can record.
    expect(reads).toEqual([[21, 22, 23]]);
    // A failed read proves nothing: the signal check decides alone. No id answers: no read.
    expect(orphanedSessionEnds(['Reused'], new Map(), [], held, producer, answers, () => null)).toEqual([]);
    expect(orphanedSessionEnds(['Dead'], new Map(), [], held, producer, answers, starts).length).toBe(1);
    expect(reads.length).toBe(1);
});
test('the orphan scan replaces successful or prior non-death ends only for an attempt that started after the prior end', async () => {
    const { orphanedSessionEnds } = await import('../packages/fleet/src/swarm');
    const ended = new Map([
        ['Retired', { at: 100, reason: 'done after 1 runs' }],
        ['SameSession', { at: 100, reason: 'done after 1 runs' }],
        ['SameStopped', { at: 100, reason: 'stopped after 1 runs' }],
        ['Died', { at: 100, reason: 'died during cows' }],
        ['OwnerPause', { at: 100, reason: 'stopped by owner' }],
        ['Stopped', { at: 100, reason: 'stopped after 1 runs' }],
        ['Blocked', { at: 100, reason: 'blocked: unfinished order' }],
        ['GaveUp', { at: 100, reason: 'gave-up after 21 runs' }],
        ['ReleasePaused', { at: 100, reason: 'release-paused: pin missing' }],
    ]);
    const held = (account: string) => ({
        state: 'held' as const, account, server: 's', domain: 'live' as const,
        attemptId: 'new-' + account, reason: 'session active or outcome unknown',
    });
    const producer = (account: string) => ({
        pid: 11,
        createdAt: account === 'SameSession' || account === 'SameStopped' ? 90 : 150,
        updatedAt: 200,
    });
    const out = orphanedSessionEnds(
        ['Retired', 'SameSession', 'SameStopped', 'Died', 'OwnerPause', 'Stopped', 'Blocked', 'GaveUp', 'ReleasePaused'],
        ended, [], held, producer, () => false,
    );
    expect(out).toEqual([
        ['Retired', 'exit orphaned: attempt new-Retired owner 11 gone'],
        ['Stopped', 'exit orphaned: attempt new-Stopped owner 11 gone'],
        ['Blocked', 'exit orphaned: attempt new-Blocked owner 11 gone'],
        ['GaveUp', 'exit orphaned: attempt new-GaveUp owner 11 gone'],
        ['ReleasePaused', 'exit orphaned: attempt new-ReleasePaused owner 11 gone'],
    ]);
});

test('the orphan scan replaces an exit unknown end (a lost process, as after a reboot) for the held attempt', async () => {
    const { orphanedSessionEnds } = await import('../packages/fleet/src/swarm');
    const ended = new Map([['Rebooted', { at: 300, reason: 'exit unknown' }], ['Died', { at: 300, reason: 'died during cows' }]]);
    const held = (account: string) => ({
        state: 'held' as const, account, server: 's', domain: 'live' as const,
        attemptId: 'cut-' + account, reason: 'session active or outcome unknown',
    });
    // The attempt started before the end: it is the session that the end lost.
    const producer = () => ({ pid: 12, createdAt: 100, updatedAt: 250 });
    expect(orphanedSessionEnds(['Rebooted', 'Died'], ended, [], held, producer, () => false))
        .toEqual([['Rebooted', 'exit orphaned: attempt cut-Rebooted owner 12 gone']]);
    // A live owner keeps the end.
    expect(orphanedSessionEnds(['Rebooted'], ended, [], held, producer, () => true, () => null)).toEqual([]);
});

test('the orphan scan refreshes an older orphan end for a newer held attempt only', async () => {
    const { orphanedSessionEnds } = await import('../packages/fleet/src/swarm');
    const prior = { at: 100, reason: 'exit orphaned: attempt old owner 10 gone' };
    const ended = new Map([
        ['Mightyrod', prior],
        ['AlreadyCurrent', { ...prior, at: 200 }],
        ['OwnerStopped', { at: 100, reason: 'stopped by owner' }],
        ['OwnerAlive', prior],
        ['StillBusy', prior],
    ]);
    const held = (account: string) => ({
        state: 'held' as const, account, server: 's', domain: 'live' as const,
        attemptId: 'new-' + account, reason: 'ended stopped',
    });
    const producer = (account: string) => ({ pid: account === 'OwnerAlive' ? 12 : 11, createdAt: 50, updatedAt: 200 });
    const out = orphanedSessionEnds(
        ['mightyrod', 'AlreadyCurrent', 'OwnerStopped', 'OwnerAlive', 'StillBusy'], ended,
        ['stillbusy'], held, producer, pid => pid === 12,
    );
    expect(out).toEqual([['Mightyrod', 'exit orphaned: attempt new-mightyrod owner 11 gone']]);
});
test('the orphan scan finds lifecycle accounts outside the plan and skips the protected accounts', async () => {
    const { orphanedSessionEnds, lifecycleAccounts } = await import('../packages/fleet/src/swarm');
    const dir = mkdtempSync(join(tmpdir(), 'lifecycle-'));
    try {
        for (const [folder, account] of [['offplan', 'OffPlan'], ['haggis', 'Haggis']]) {
            mkdirSync(join(dir, folder), { recursive: true });
            writeFileSync(join(dir, folder, 'latest.json'), JSON.stringify({ account }));
        }
        mkdirSync(join(dir, 'broken'));
        expect(lifecycleAccounts(dir).sort()).toEqual(['Haggis', 'OffPlan']);
        const held = (a: string) => ({ state: 'held' as const, account: a, server: 's', domain: 'live' as const, attemptId: 'id', reason: 'r' });
        expect(orphanedSessionEnds(lifecycleAccounts(dir), new Map(), [], held, () => ({ pid: 5, createdAt: 1, updatedAt: 2 }), () => false).map(([a]) => a)).toEqual(['OffPlan']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('two jobs for one account do not queue a resume on every tick', () => {
    const planned = [parseJob({ account: 'YewFirst', script: 'scripts/session-check.ts', enabled: false } as any), parseJob({ account: 'YewFirst', script: 'scripts/aio-market.ts', enabled: true } as any)]
        .filter((p): p is Exclude<typeof p, { error: string }> => !('error' in p));
    const enabled = enabledByAccount(planned);
    expect(enabled.get('yewfirst')).toBe(true);
    const previous = new Map<string, boolean>(), pending = new Set<string>();
    for (let tick = 0; tick < 3; tick++) for (const p of planned) for (const a of p.accounts) observeEnabled([a], enabled.get(a.toLowerCase()) === true, previous, pending);
    expect(pending.size).toBe(0);
    expect(enabledByAccount([parseJob({ account: 'Moneyshot', script: 'scripts/x.ts', enabled: false } as any)].filter((p): p is Exclude<typeof p, { error: string }> => !('error' in p))).get('moneyshot')).toBe(false);
});

test('a host job off beside one account on and one off reads each account on its own', () => {
    const ok = (p: ReturnType<typeof parseJob>): p is Exclude<typeof p, { error: string }> => !('error' in p);
    const planned = [
        parseJob({ accounts: ['A', 'B'], host: true, script: 'scripts/quest-chain.ts', enabled: false } as any),
        parseJob({ account: 'A', script: 'scripts/x.ts', enabled: true } as any),
        parseJob({ account: 'B', script: 'scripts/y.ts', enabled: false } as any),
    ].filter(ok);
    const enabled = enabledByAccount(planned);
    expect([enabled.get('a'), enabled.get('b')]).toEqual([true, false]);
    const previous = new Map<string, boolean>(), pending = new Set<string>();
    for (let tick = 0; tick < 3; tick++) for (const p of planned) for (const a of p.accounts) observeEnabled([a], enabled.get(a.toLowerCase()) === true, previous, pending);
    expect(pending.size).toBe(0);
});

test('a run another job of the account started is foreign to a job that is off or changed; its own run is not', () => {
    const ok = (p: ReturnType<typeof parseJob>): p is Exclude<typeof p, { error: string }> => !('error' in p);
    const standing = parseJob({ account: 'Rod', script: 'scripts/goldfarm.ts', enabled: true, standing: true, env: { KNIGHT_SPOT: '1,1' } } as any);
    const finished = parseJob({ account: 'Rod', script: 'scripts/session-check.ts', enabled: false, env: { CAP: '1600' } } as any);
    const planned = [standing, finished].filter(ok);
    const run = { revision: missionSignature(planned[0]!.job) };
    expect(foreignRun(planned, planned[1]!, run)).toBe(true);
    expect(foreignRun(planned, planned[0]!, run)).toBe(false);
    expect(foreignRun(planned, planned[0]!, { revision: 'changed-mission' })).toBe(false);
});

import { SWARM_STOP, clearSwarmStop, controllerStoppedEnd, swarmWroteStop, standingEndRetryable, standingRetryable, standingRetryDue, supplyExhaustedResult, writeSwarmStop, runningJobState, supervisorEndLine } from '../packages/fleet/src/swarm';

for(const [enabled,stopAll,label] of [[false,false,'disabled job'],[true,true,'global stop']] as const){
    test(`a running ${label} preserves the owner's pause through automatic resume`,()=>{
        const base=mkdtempSync(join(tmpdir(),'swarm-running-owner-')),file=join(base,'stop-Helper');
        try{
            const pause='owner pause: keep Helper offline\n';
            writeFileSync(file,pause);
            const job:Job={account:'Helper',script:'scripts/goldfarm.ts',enabled};
            const parsed=parseJob(job);if('error' in parsed)throw Error(parsed.error);
            const run={accounts:['Helper'],started:100,revision:missionSignature(job)};
            expect(runningJobState(parsed,run,new Map(),new Set(),stopAll,()=>file)).toEqual({Helper:'stopping'});
            expect(readFileSync(file,'utf8')).toBe(pause);
            expect(clearSwarmStop(file)).toBe(false);
            expect(readFileSync(file,'utf8')).toBe(pause);
        }finally{rmSync(base,{recursive:true,force:true});}
    });
}

test('stopping a running job creates a controller stop when no pause exists',()=>{
    const base=mkdtempSync(join(tmpdir(),'swarm-running-stop-')),file=join(base,'stop-Helper');
    try{
        const job:Job={account:'Helper',script:'scripts/goldfarm.ts',enabled:false};
        const parsed=parseJob(job);if('error' in parsed)throw Error(parsed.error);
        const run={accounts:['Helper'],started:100,revision:missionSignature(job)};
        expect(runningJobState(parsed,run,new Map(),new Set(),false,()=>file)).toEqual({Helper:'stopping'});
        expect(readFileSync(file,'utf8')).toBe(SWARM_STOP.job);
        expect(clearSwarmStop(file)).toBe(true);
        expect(existsSync(file)).toBe(false);
    }finally{rmSync(base,{recursive:true,force:true});}
});
test('a standing retry needs proof that the account is offline; a confirmed logout is enough with no status file', () => {
    const live = 'rs-sdk-demo.fly.dev', now = 10_000_000, old = now - 16 * 60_000;
    // No status file: the confirmed logout decides alone.
    expect(standingRetryDue(undefined, true, now)).toBe(true);
    expect(standingRetryDue(undefined, false, now)).toBe(false);
    // A status of another server never starts a live retry.
    expect(standingRetryDue({ server: 'localhost', result: 'fail x', at: old }, true, now)).toBe(false);
    // A live status: a confirmed logout, or a finished result that is 15 minutes old.
    expect(standingRetryDue({ server: live, result: '', at: old }, true, now)).toBe(true);
    expect(standingRetryDue({ server: live, result: 'fail x', at: old }, false, now)).toBe(true);
    expect(standingRetryDue({ server: live, result: 'fail x', at: now - 60_000 }, false, now)).toBe(false);
    expect(standingRetryDue({ server: live, result: '', at: old }, false, now)).toBe(false);
});
test('the controller knows its own stop files, and a standing job retries the ends a plan removal or a lost process leaves', () => {
    for (const t of Object.values(SWARM_STOP)) expect(swarmWroteStop(t)).toBe(true);
    // A lost lease logs the runs out with the worker's own refusal text; the next controller's planner clears it.
    expect(SWARM_STOP.lease).toBe('fleet controller lease unavailable');
    expect(swarmWroteStop(`${SWARM_STOP.lease}\n`)).toBe(true);
    expect(swarmWroteStop('hold offline until the GE pilot')).toBe(false);
    expect(swarmWroteStop(undefined)).toBe(false);
    for (const r of ['blocked: no food', 'gave-up after 3 runs', 'exit unknown']) expect(standingRetryable(r)).toBe(true);
    for (const r of ['died', 'done after 1 runs', 'exit 1', 'release-paused: pin missing', 'stopped after 3 runs and more']) expect(standingRetryable(r)).toBe(false);
    // A stopped end is the stop file's unless the account's RESULT says no food, the supervisor's other stopped end.
    expect(standingRetryable('stopped after 3 runs', 'fail stop file ticks=6888 picks=1550')).toBe(true);
    expect(standingRetryable('stopped after 3 runs', 'RESULT fail stop file ticks=10')).toBe(true);
    // Trooper and cow mode word a stop-file end their own way; a run that ended ok under the file is stopped too.
    expect(standingRetryable('stopped after 2 runs', 'fail mode=giant ok=false creditedKills=12 trainSkill=Strength stop=stop-file failure=no trooper progress: bounded target unmet')).toBe(true);
    expect(standingRetryable('stopped after 0 runs', 'ok mode=cow ok=true creditedKills=8 stop=max-kills')).toBe(true);
    expect(standingRetryable('stopped after 1 runs', 'fail fleet controller lease unavailable ticks=40')).toBe(true);
    expect(standingRetryable('stopped after 1 runs', 'fail no food')).toBe(false);
    expect(standingRetryable('stopped after 1 runs', 'RESULT fail no food ticks=900')).toBe(false);
    expect(standingRetryable('stopped after 1 runs')).toBe(false);
    const alchExhausted = 'fail alch level=98 gained=0 xp=0 strike=0 low=0 high=0 stop=supplies ticks=5 failure=no alch progress: the bank holds no supplies for one cast';
    const prayerExhausted = 'fail mode=prayer ok=false gained=0 targetMet=false target=99 buried=0 attempts=0 initialBones=6 boneBank=6 heldBones=0 consumed=0 xpGain=0 initialXp=988950 finalXp=988950 finalLevel=98 stop=input-insufficient';
    const prayerTruncated = 'fail mode=prayer ok=false gained=0 targetMet=false target=99 buried=0 attempts=0 initialBones=6 boneBank=6 heldBones=0 consumed=0 xpGain=0 initialXp=988950 finalXp=988950 finalLevel=98 firstBoneXp=0 rateVerified=false toggledOn=false toggledOff=true prayerPointsOn=0 prayerPointsFinal=9 bankOb';
    const prayerNotExhausted = 'fail mode=prayer ok=false gained=0 targetMet=false target=99 buried=0 attempts=0 initialBones=12 boneBank=12 heldBones=0 consumed=0 xpGain=0 initialXp=988950 finalXp=988950 finalLevel=98 firstBoneXp=0';
    expect(supplyExhaustedResult(alchExhausted)).toBe(true);
    expect(supplyExhaustedResult(prayerExhausted)).toBe(true);
    expect(supplyExhaustedResult(prayerTruncated, { BONE_RESERVE: '6' })).toBe(true);
    expect(supplyExhaustedResult(prayerTruncated, { BONE_RESERVE: '5' })).toBe(false);
    expect(supplyExhaustedResult(prayerNotExhausted, { BONE_RESERVE: '6' })).toBe(false);
    expect(standingRetryable('blocked after 1 runs', alchExhausted)).toBe(false);
    expect(standingRetryable('blocked after 1 runs', prayerExhausted)).toBe(false);
    expect(standingRetryable('stopped after 1 runs', prayerExhausted)).toBe(false);
    expect(standingRetryable('stopped after 1 runs', prayerTruncated, true, { BONE_RESERVE: '6' })).toBe(false);
    expect(standingRetryable('blocked after 1 runs', 'fail no progress: target unreachable')).toBe(true);
    expect(standingRetryable('blocked after 1 runs', prayerNotExhausted, true, { BONE_RESERVE: '6' })).toBe(true);
});

test('a standing job starts again after a controller stop that its worker answered with RESULT ok', () => {
    // The last lines of the rune rock watcher when the controller gave its lease back for a reload.
    const status = 'ok runite-spotter changes=4 end=stop';
    const result = 'RESULT ok runite-spotter site=heroes-runite ahead=2 changes=4 end=stop stopped=fleet controller lease unavailable';
    const own = supervisorEndLine('SUPERVISE end done after 3 runs')!;
    expect(standingRetryable(own, status)).toBe(false);
    const end = controllerStoppedEnd(own, result);
    expect(end).toBe('stopped after 3 runs');
    expect(standingRetryable(end, status)).toBe(true);
    for (const text of Object.values(SWARM_STOP)) expect(controllerStoppedEnd('done after 1 runs', `RESULT ok watch end=stop stopped=${text}`)).toBe('stopped after 1 runs');
    // A finished job, an owner's stop text and each other end keep the reason of the supervisor.
    expect(controllerStoppedEnd('done after 1 runs', 'RESULT ok runite-spotter site=heroes-runite ahead=2 changes=4 end=done')).toBe('done after 1 runs');
    expect(controllerStoppedEnd('done after 1 runs', 'RESULT ok watch end=stop stopped=hold offline until the GE pilot')).toBe('done after 1 runs');
    expect(controllerStoppedEnd('gave-up after 4 runs', result)).toBe('gave-up after 4 runs');
    expect(controllerStoppedEnd('exit unknown', undefined)).toBe('exit unknown');
});

test('a finite standing job opts out of standing retries', () => {
    const job = {account:'Crafter',script:'scripts/aio.ts',enabled:true,standing:true,standingRetry:false,repeat:false,maxRestarts:0};
    const parsed=parseJob(job);expect(parsed).not.toHaveProperty('error');
    for(const reason of ['gave-up after 1 runs','blocked: unfinished order','exit unknown','stopped after 1 runs']){
        expect(standingRetryable(reason,'RESULT fail unfinished order')).toBe(true);
        expect(standingRetryable(reason,'RESULT fail unfinished order',false)).toBe(false);
    }
    for(const value of ['false',0,null])expect(parseJob({...job,standingRetry:value} as unknown as Job)).toEqual({error:'bad standingRetry'});
});

test('standingEndRetryable allows a new standing mission to clear a non-supply-exhausted stopped end', () => {
    const finiteJob = { standingRetry: false, env: {} };
    expect(standingEndRetryable({ reason: 'stopped after 1 runs', revision: 'old-rev' }, finiteJob, 'old-rev', 'ok fleet-trade x')).toBe(false);
    expect(standingEndRetryable({ reason: 'stopped after 1 runs' }, finiteJob, 'new-rev', 'ok fleet-trade x')).toBe(false);
    expect(standingEndRetryable({ reason: 'stopped after 1 runs', revision: 'old-rev' }, finiteJob, 'new-rev', 'ok fleet-trade x')).toBe(true);
    expect(standingEndRetryable({ reason: 'stopped after 1 runs', revision: 'old-rev' }, finiteJob, 'new-rev', 'fail no food')).toBe(false);
    expect(standingEndRetryable({ reason: 'stopped after 1 runs', revision: 'old-rev' }, finiteJob, 'new-rev')).toBe(false);
    expect(standingEndRetryable({ reason: 'blocked after 1 runs', revision: 'old-rev' }, finiteJob, 'new-rev', 'fail x')).toBe(false);
    expect(standingEndRetryable({ reason: 'died after 1 runs', revision: 'old-rev' }, finiteJob, 'new-rev', 'fail died')).toBe(false);
});


test('controller stop and resume preserve a stop file the owner wrote', () => {
    const parent = resolve(tmpdir()), base = mkdtempSync(join(parent, 'rsbot-stop-owner-'));
    try {
        const file = join(base, 'stop-Helper');
        writeSwarmStop(file, SWARM_STOP.all);
        expect(readFileSync(file, 'utf8')).toBe(SWARM_STOP.all);
        writeFileSync(file, 'owner pause');
        writeSwarmStop(file, SWARM_STOP.removed);
        expect(clearSwarmStop(file)).toBe(false);
        expect(readFileSync(file, 'utf8')).toBe('owner pause');
        writeFileSync(file, SWARM_STOP.job);
        expect(clearSwarmStop(file)).toBe(true);
        writeSwarmStop(file, SWARM_STOP.lease);
        expect(clearSwarmStop(file)).toBe(true);
        expect(existsSync(file)).toBe(false);
    } finally {
        if (/^rsbot-stop-owner-[^\\/]+$/.test(relative(parent, base))) rmSync(base, { recursive: true });
    }
});

import { adoptedRunAlive, PID_START_SLACK_MS } from '../packages/fleet/src/swarm';
test('an adopted run whose pid a later process holds is ended', () => {
    const run = { pid: 2856, started: 1_000_000 }, answers = () => true, gone = () => false;
    // The id answers a signal, but its process started after the run record: a different process.
    expect(adoptedRunAlive(run, answers, new Map([[2856, run.started + PID_START_SLACK_MS + 1]]))).toBe(false);
    // The supervisor starts before the record is written, and stays the run's process.
    expect(adoptedRunAlive(run, answers, new Map([[2856, run.started - 40]]))).toBe(true);
    expect(adoptedRunAlive(run, answers, new Map([[2856, run.started + PID_START_SLACK_MS]]))).toBe(true);
    // A failed read, or a table without the id, proves nothing: the signal check decides alone.
    expect(adoptedRunAlive(run, answers, null)).toBe(true);
    expect(adoptedRunAlive(run, answers, new Map([[10568, run.started + 60_000]]))).toBe(true);
    expect(adoptedRunAlive(run, gone, null)).toBe(false);
    expect(adoptedRunAlive(run, gone, new Map([[2856, run.started - 40]]))).toBe(false);
    // A record without a start time cannot prove a different process.
    expect(adoptedRunAlive({ pid: 2856 } as { pid: number; started: number }, answers, new Map([[2856, 5_000_000]]))).toBe(true);
});

test('the swarm declares to each job process how many bots it holds', () => {
    expect(botCountEnv(['Rod'])).toEqual({ SWARM_BOTS: '1' });
    expect(botCountEnv(['Donor', 'Receiver', 'Third'])).toEqual({ SWARM_BOTS: '3' });
});

// A squad job is one orchestrated run: one supervisor for all its accounts (supervisorCommand, orchestrate). Its death end
// (RESULT fail died, scripts/pk-squad.ts squadEnd) reaches every account of the job and holds all of them, repeat or not.
test('a squad job that ends in a death holds every member and a repeating job does not start it again', () => {
    const accounts = ['Squad1', 'Squad2', 'Squad3', 'Squad4'];
    const command = supervisorCommand({ key: 'Squad1', accounts, host: false, job: { script: 'scripts/aio-pvp.ts', args: ['squad'], orchestrate: true, repeat: true } } as any, accounts);
    expect(command.slice(0, 4)).toEqual(['bun', '--smol', 'packages/practice/src/supervise.ts', 'Squad1']);
    expect(command).toEqual(expect.arrayContaining(['Squad2', 'Squad3', 'Squad4']));
    // The supervisor prints one end line for the run, and the swarm gives that reason to each account of the run.
    const end = supervisorEndLine('SUPERVISE end died after 1 runs');
    expect(end).toBe('died after 1 runs');
    expect(persistentEnd(end!)).toBe(true);
    const ended = new Map(accounts.map(a => [a, { reason: end!, at: 1000, revision: 'r1' }]));
    const repeating = startable(accounts, true, ended, () => Infinity);
    expect(repeating.start).toEqual([]);
    expect(repeating.blocked).toEqual(Object.fromEntries(accounts.map(a => [a, 'ended: died after 1 runs'])));
    expect(startable(accounts, false, ended, () => Infinity).start).toEqual([]);
    // A new revision of the job does not clear a death (only a done end is a new mission), and neither does a resume.
    expect(startable(accounts, true, ended, () => Infinity, undefined, 'r2').start).toEqual([]);
    const pending = new Set(accounts.map(a => a.toLowerCase())), cleared: string[] = [];
    applyResume(accounts, false, ended as any, pending, a => cleared.push(a));
    expect([...ended.keys()]).toEqual(accounts);
    // A finished squad (done) with repeat starts again.
    const done = new Map(accounts.map(a => [a, { reason: 'done after 1 runs', at: 1000 }]));
    expect(startable(accounts, true, done, () => Infinity).start).toEqual(accounts);
});

// A squad job with one death holds the account that died. The other members end `released` and start again.
test('a five-member squad job with one death holds one account, and the others are released with no hold', () => {
    const accounts = ['Squad1', 'Squad2', 'Squad3', 'Squad4', 'Squad5'];
    // The supervisor logs the RESULT line cut at 200 characters, so the names come early in it.
    const line = 'SUPERVISE run 1 exit 1: RESULT fail died squad accounts=5 diedAccounts=Squad3 kills=3 killReceipts=3 receiptDomain=live feedMatched=3 gangDied=3 died=1 taken=500 trips=1 pic';
    expect(diedAccountsOf(line)).toEqual(['Squad3']);
    expect(diedAccountsOf('SUPERVISE run 1 exit 1: RESULT fail died squad accounts=5 kills=3 died=1')).toBeUndefined();
    expect(diedAccountsOf('SUPERVISE run 1 exit 0: RESULT ok squad accounts=5 diedAccounts=Squad3')).toBeUndefined();
    const ends = endsOfRun(accounts, 'died after 1 runs', diedAccountsOf(line));
    expect([...ends]).toEqual([['Squad1', 'released after 1 runs'], ['Squad2', 'released after 1 runs'], ['Squad3', 'died after 1 runs'], ['Squad4', 'released after 1 runs'], ['Squad5', 'released after 1 runs']]);
    expect(persistentEnd('released after 1 runs')).toBe(false);
    const ended = new Map([...ends].map(([a, reason]) => [a, { reason, at: 1000, revision: rev('scripts/aio-pvp.ts') }]));
    for (const repeat of [true, false]) {
        const s = startable(accounts, repeat, ended, () => Infinity);
        expect(s.start).toEqual(['Squad1', 'Squad2', 'Squad4', 'Squad5']);
        expect(s.blocked).toEqual({ Squad3: 'ended: died after 1 runs' });
    }
    // Names in any case. A run that names no account of the job, or no account at all, gives every account the run's end. Other ends are not split.
    expect(endsOfRun(accounts, 'died after 1 runs', ['squad3']).get('Squad3')).toBe('died after 1 runs');
    expect([...endsOfRun(accounts, 'died after 1 runs', undefined).values()]).toEqual(Array(5).fill('died after 1 runs'));
    expect([...endsOfRun(accounts, 'died after 1 runs', []).values()]).toEqual(Array(5).fill('died after 1 runs'));
    expect([...endsOfRun(accounts, 'blocked after 1 runs', ['Squad3']).values()]).toEqual(Array(5).fill('blocked after 1 runs'));
    // The named account is not in the job: nothing matches, so every member is held.
    expect([...endsOfRun(accounts, 'died after 1 runs', ['Other']).values()]).toEqual(Array(5).fill('died after 1 runs'));
    // Repairing a released member holds no script (only a death does); repairing the dead one does.
    const holds: ScriptHold[] = [];
    expect(applyEndRepair({ account: 'Squad1', endedAt: 1000, ...proofRef }, ended, [], confirmed, holds).changed).toBe(true);
    expect(holds).toEqual([]);
    expect(applyEndRepair({ account: 'Squad3', endedAt: 1000, ...proofRef }, ended, [], confirmed, holds).changed).toBe(true);
    expect(holds.map(h => [h.account, h.script, h.reason])).toEqual([['Squad3', 'scripts/aio-pvp.ts', 'died after 1 runs']]);
});

test('a name with a space is one account: the line writes an underscore and the end compares both forms', () => {
    const accounts = ['Sq 1', 'Sq 2', 'Sq 3'];
    const line = 'SUPERVISE run 1 exit 1: RESULT fail died squad accounts=3 diedAccounts=Sq_3 kills=1 died=1 taken=0 trips=0 picked={}';
    expect(diedAccountsOf(line)).toEqual(['Sq_3']);
    expect([...endsOfRun(accounts, 'died after 1 runs', diedAccountsOf(line))]).toEqual([['Sq 1', 'released after 1 runs'], ['Sq 2', 'released after 1 runs'], ['Sq 3', 'died after 1 runs']]);
});

test('a name list that the 200-character cut ends is not read, so every member is held', () => {
    const names = Array.from({ length: 14 }, (_, i) => `LongName${String(i).padStart(4, '0')}`);
    const full = `SUPERVISE run 1 exit 1: RESULT fail died squad accounts=14 diedAccounts=${names.join(',')} kills=1 died=14 taken=0 trips=0 picked={}`;
    const cut = full.slice(0, 200);
    expect(cut.length).toBe(200);
    expect(diedAccountsOf(cut)).toBeUndefined();
    expect([...endsOfRun(names, 'died after 1 runs', diedAccountsOf(cut)).values()]).toEqual(Array(14).fill('died after 1 runs'));
    // A cut inside a name before the end of the list is not read either, and the full line is.
    expect(diedAccountsOf(full.slice(0, 150))).toBeUndefined();
    expect(diedAccountsOf(full)).toEqual(names);
});

test('a squad is one orchestrate job: the released members do not start while the dead one is held', () => {
    const accounts = ['Squad1', 'Squad2', 'Squad3'];
    const job: Job = { accounts, orchestrate: true, host: false, script: 'scripts/pk-squad.ts', enabled: true, repeat: true };
    const parsed = parseJob(job);
    if ('error' in parsed) throw Error(parsed.error);
    const ends = endsOfRun(accounts, 'died after 1 runs', ['Squad3']);
    const ended = new Map([...ends].map(([a, reason]) => [a, { reason, at: 1000, revision: rev('scripts/pk-squad.ts') }]));
    const selection = startable(accounts, true, ended, () => Infinity);
    expect(selection.start).toEqual(['Squad1', 'Squad2']);
    const gated = completeJobCandidates(parsed, selection);
    expect(gated.start).toEqual([]);
    expect(gated.blocked).toEqual({ Squad1: 'waiting: all orchestrator participants required', Squad2: 'waiting: all orchestrator participants required', Squad3: 'ended: died after 1 runs' });
});

// The kit-restored repair clears the died hold of a PvP script for the account that died, on a passing kit receipt.
describe('kit-restored repair', () => {
    const NOW = 1_800_000_000_000, STATUS = 'a'.repeat(64);
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
    const hold = (o: Partial<ScriptHold> = {}): ScriptHold => ({ account: 'Squad3', script: 'scripts/aio-pvp.ts', at: NOW - 3_600_000, reason: 'died after 1 runs', heldAt: NOW - 3_000_000, ...o });
    function setup(receipt: Record<string, unknown> = {}, o: { at?: number; hash?: string } = {}) {
        const dir = mkdtempSync(join(tmpdir(), 'kit-restored-')); dirs.push(dir);
        const at = o.at ?? NOW - 60_000, body = { schema: 'squad-ready/1', account: 'Squad3', ok: true, rule: 'gang-chain-bind', at, statusAt: at - 1000, bankAt: at - 2000, statusSha256: STATUS, reasons: [], ...receipt };
        const text = JSON.stringify(body), receiptPath = join(dir, 'Squad3.json');
        writeFileSync(receiptPath, text);
        const sha = o.hash ?? createHash('sha256').update(text).digest('hex');
        const request = { kind: 'kit-restored', account: 'Squad3', script: 'scripts/aio-pvp.ts', holdAt: NOW - 3_600_000, ...proofRef, kit: { receiptPath, receiptSha256: sha, at: body.at as number } };
        const proofs: RepairProofs = { ...confirmed, now: () => NOW, statusSha256: () => STATUS };
        return { request, proofs, receiptPath };
    }

    test('a passing receipt of the fresh snapshot clears the hold of a PvP death, and only that hold', () => {
        const { request, proofs } = setup();
        const target = hold(), otherAccount = hold({ account: 'Squad4' }), otherScript = hold({ script: 'scripts/aio-fighter.ts' }), otherAt = hold({ at: NOW - 7_200_000 });
        const holds = [target, otherAccount, otherScript, otherAt];
        const result = applyKitRestored(request, holds, [], proofs);
        expect(result.changed).toBe(true);
        expect(target.restored).toMatchObject({ at: NOW - 60_000, receiptSha256: request.kit.receiptSha256, recordedAt: NOW });
        // The other holds stay open, and the cleared one stays in the history but no longer blocks.
        for (const h of [otherAccount, otherScript, otherAt]) expect(h.restored).toBeUndefined();
        // An earlier death hold of the same account and script (another `at`) stays open: only the hold of the named death is cleared.
        expect(openHold(holds, 'Squad3', 'scripts/aio-pvp.ts')).toBe(otherAt);
        expect(openHold([target], 'Squad3', 'scripts/aio-pvp.ts')).toBeUndefined();
        expect(openHold(holds, 'Squad4', 'scripts/aio-pvp.ts')).toBe(otherAccount);
        expect(openHold(holds, 'Squad3', 'scripts/aio-fighter.ts')).toBe(otherScript);
        expect(applyKitRestored(request, holds, [], proofs)).toEqual({ changed: false, reason: 'hold already restored' });
    });

    test('a hold that is not a PvP death, an active account, a failing or old or foreign receipt and a changed snapshot refuse', () => {
        const run = (h: ScriptHold, o: Parameters<typeof setup>[0] = {}, opt: Parameters<typeof setup>[1] = {}, active: string[] = [], proofsPatch: Partial<RepairProofs> = {}) => {
            const { request, proofs } = setup(o, opt);
            return applyKitRestored(request, [h], active, { ...proofs, ...proofsPatch });
        };
        // Not a PvP death: a route script, or a hold of another end kind.
        expect(run(hold({ script: 'scripts/aio-fighter.ts' })).reason).toBe('no matching open hold');
        const route = setup(); route.request.script = 'scripts/aio-fighter.ts';
        expect(applyKitRestored(route.request, [hold({ script: 'scripts/aio-fighter.ts' })], [], route.proofs).reason).toBe('not the hold of a PvP death');
        expect(run(hold({ reason: 'blocked after 1 runs' })).reason).toBe('not the hold of a PvP death');
        expect(run(hold({ account: 'Other' })).reason).toBe('no matching open hold');
        expect(run(hold(), {}, {}, ['squad3']).reason).toBe('account still active');
        // The receipt: fails the check, is for another account, is older than the death or than 15 minutes, has another hash or a changed snapshot.
        expect(run(hold(), { ok: false }).reason).toBe('kit receipt is not a passing squad-ready check of this account');
        expect(run(hold(), { account: 'Squad4' }).reason).toBe('kit receipt is not a passing squad-ready check of this account');
        expect(run(hold(), { schema: 'other/1' }).reason).toBe('kit receipt is not a passing squad-ready check of this account');
        expect(run(hold(), {}, { at: NOW - 4_000_000 }).reason).toBe('kit receipt is not newer than the death');
        expect(run(hold(), {}, { at: NOW - 16 * 60_000 }).reason).toBe('kit receipt is stale');
        expect(run(hold(), {}, { hash: 'b'.repeat(64) }).reason).toBe('kit receipt hash changed');
        expect(run(hold(), {}, {}, [], { statusSha256: () => 'c'.repeat(64) }).reason).toBe('kit receipt does not match the current status snapshot');
        expect(run(hold(), {}, {}, [], { statusSha256: () => undefined }).reason).toBe('kit receipt does not match the current status snapshot');
        // No logout proof: refused like every repair.
        expect(run(hold(), {}, {}, [], { readProof: () => ({ state: 'held', reason: 'no producer logout proof' } as any) }).changed).toBe(false);
        const missing = setup(); rmSync(missing.receiptPath);
        expect(applyKitRestored(missing.request, [hold()], [], missing.proofs).reason).toBe('kit receipt missing or malformed');
        expect(applyKitRestored({ ...missing.request, kit: undefined }, [hold()], [], missing.proofs).reason).toBe('invalid kit-restored request');
    });
});

test('the swarm state file is replaced whole: a failed write leaves the previous state and no temporary file', () => {
 const dir = mkdtempSync(join(tmpdir(), 'swarm-state-')), file = join(dir, 'swarm-state.json');
 try {
  writeStateFile(file, '{"at":1}');
  expect(readFileSync(file, 'utf8')).toBe('{"at":1}');
  // A write that stops half way never reaches the state file.
  expect(() => writeStateFile(file, '{"at":2}', (path, data) => { writeFileSync(path, data.slice(0, 3)); throw Error('disk full'); })).toThrow('disk full');
  expect(readFileSync(file, 'utf8')).toBe('{"at":1}');
  expect(readdirSync(dir)).toEqual(['swarm-state.json']);
  // A rename that fails keeps the previous file and removes the temporary file.
  expect(() => writeStateFile(file, '{"at":3}', writeFileSync, () => { throw Error('rename refused'); })).toThrow('rename refused');
  expect(readFileSync(file, 'utf8')).toBe('{"at":1}');
  expect(readdirSync(dir)).toEqual(['swarm-state.json']);
  // The state at each instant of a good write is a whole file (the rename is the only step that changes it).
  let seen = '';
  writeStateFile(file, '{"at":4}', writeFileSync, (from, to) => { seen = readFileSync(file, 'utf8'); writeFileSync(to, readFileSync(from, 'utf8')); rmSync(from); });
  expect(seen).toBe('{"at":1}');
  expect(readFileSync(file, 'utf8')).toBe('{"at":4}');
 } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failed controller tick ends no run, and only a controller whose ticks all fail starts again', () => {
    const lines: string[] = [], exits: number[] = [];
    let broken = true, ticks = 0;
    const tick = guardTick(() => { ticks++; if (broken) throw Object.assign(Error('EPERM: rename swarm-state.json'), { code: 'EPERM' }); },
        { log: line => lines.push(line), exit: code => { exits.push(code); } });
    for (let i = 1; i < MAX_FAILED_TICKS; i++) tick();
    expect(ticks).toBe(MAX_FAILED_TICKS - 1);
    expect(exits).toEqual([]);
    expect(lines.length).toBe(5);
    expect(lines[0]).toMatch(/^SWARM tick failed 1 in a row, the runs go on: Error: EPERM: rename swarm-state\.json/);
    // One good tick starts the count again.
    broken = false; tick(); broken = true;
    for (let i = 1; i < MAX_FAILED_TICKS; i++) tick();
    expect(exits).toEqual([]);
    tick();
    expect(exits).toEqual([3]);
});

test('an end record that the disk refused does not throw and is written by a later tick', () => {
    const dir = mkdtempSync(join(tmpdir(), 'swarm-ends-')), folder = join(dir, 'gone'), file = join(folder, 'swarm-deaths.json');
    try {
        const ended = new Map([['Miner', { at: 1, reason: 'died after 1 runs' }]]), writer = endRecordWriter(file, ended);
        writer.save();
        writer.retry();
        expect(existsSync(file)).toBe(false);
        mkdirSync(folder);
        writer.retry();
        expect(loadEnded(file).get('Miner')?.reason).toBe('died after 1 runs');
        // Nothing is lost now, so a tick writes nothing.
        rmSync(file);
        writer.retry();
        expect(existsSync(file)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an unregistered specialist failure clears with a fresh 404 snapshot, never with status or producer proof', async () => {
    const { applyEndRepair } = await import('../packages/fleet/src/swarm');
    const { createHash } = await import('node:crypto');
    const LIVE_SRV = 'rs-sdk-demo.fly.dev', now = 10_000_000;
    const dir = mkdtempSync(join(tmpdir(), 'swarm-unreg-spec-'));
    try {
        const snapshotPath = join(dir, 'hiscores.json');
        const writeSnap = (patch: any = {}) => {
            const bytes = Buffer.from(JSON.stringify({
                base: 'https://rs-sdk-demo.fly.dev', tickMs: 400, takenAt: new Date(now - 60_000).toISOString(),
                profiles: [{ name: 'mineshafted', status: 404, at: now - 60_000 }], ...patch,
            }));
            writeFileSync(snapshotPath, bytes);
            return createHash('sha256').update(bytes).digest('hex');
        };
        const sha256 = writeSnap();
        const ended = () => new Map([['Mineshafted', { at: now - 120_000, reason: 'gave-up after 1 runs', revision: '["scripts/mining-specialist.ts"]' }]]);
        const proofs = (over: any = {}) => ({
            readProof: () => ({ state: 'none' }) as any, verifyLegacy: () => ({ state: 'refused', reason: 'x' }) as any,
            now: () => now, status: () => undefined, ...over,
        });
        const req = (proofOver: any = {}, account = 'Mineshafted') => ({
            account, endedAt: now - 120_000, server: LIVE_SRV,
            proof: { kind: 'unregistered-specialist', account: account.toLowerCase(), snapshotPath, snapshotSha256: sha256, profileAt: now - 60_000, ...proofOver },
        });
        expect(applyEndRepair(req(), ended(), [], proofs()).changed).toBe(true);
        expect(applyEndRepair(req(), ended(), [], proofs({ status: () => ({ name: 'Mineshafted' }) })).reason).toBe('status file exists for specialist account');
        expect(applyEndRepair(req(), ended(), [], proofs({ readProof: () => ({ state: 'held', reason: 'active' }) })).reason).toBe('producer logout state is held');
        expect(applyEndRepair(req({}, 'Mightyrod'), new Map([['Mightyrod', { at: now - 120_000, reason: 'gave-up after 1 runs' }]]), [], proofs()).reason)
            .toBe('unregistered-specialist proof is reserved for specialist accounts');
        expect(applyEndRepair(req({ profileAt: now - 180_000 }), ended(), [], proofs()).reason).toBe('invalid unregistered-specialist proof');
        const staleSha = writeSnap({ profiles: [{ name: 'mineshafted', status: 404, at: now - 4_000_000 }] });
        const olderEnded = new Map([['Mineshafted', { at: now - 5_000_000, reason: 'gave-up after 1 runs', revision: '["scripts/mining-specialist.ts"]' }]]);
        expect(applyEndRepair({ ...req({ snapshotSha256: staleSha, profileAt: now - 4_000_000 }), endedAt: now - 5_000_000 }, olderEnded, [], proofs()).reason)
            .toBe('specialist snapshot lacks fresh 404 profile');
        writeSnap({ profiles: [{ name: 'mineshafted', status: 200, at: now - 60_000 }] });
        expect(applyEndRepair(req(), ended(), [], proofs()).reason).toBe('specialist snapshot hash changed');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('a drain that waited DRAIN_STOP_MS asks only the swarm runs that hold it to log out', async () => {
    const { drainStopAccounts } = await import('../packages/fleet/src/swarm');
    const { DRAIN_STOP_MS } = await import('../packages/core/src/live-update-pending');
    const now = 1_795_640_000_000, files = ['packages/core/src/gather.ts'];
    const run = (accounts: string[], over: Partial<{ host: boolean; standing: boolean; trade: boolean; drained: string[]; ironman: boolean }> = {}) =>
        ({ accounts, host: false, standing: false, trade: false, drained: files, ...over });
    // An Ironman live runner job runs its pinned release through the pull and moves at its own stage edge: no drain stop.
    const runs = [
        run(['MineYourBiz']), run(['Walker'], { drained: [] }), run(['Trader'], { trade: true }), run(['Standing'], { standing: true }),
        run(['HostA', 'HostB'], { host: true }), run(['Recovering']), run(['haggis']), run(['IronKilt'], { ironman: true }),
    ];
    const mark = (since: number) => ({ at: now, target: 't', files, since });
    expect(drainStopAccounts(mark(now - DRAIN_STOP_MS), now, runs, ['recovering'])).toEqual(['MineYourBiz']);
    // A younger drain, no drain, and a mark from a writer with no `since` (its renewal time stands in) stop nothing.
    expect(drainStopAccounts(mark(now - DRAIN_STOP_MS + 1), now, runs, [])).toEqual([]);
    expect(drainStopAccounts(null, now, runs, [])).toEqual([]);
    expect(drainStopAccounts({ at: now, target: 't', files }, now, runs, [])).toEqual([]);
    // An aio-logistics job that runs a brain mission (its status row names chain.ts, not the trade entry) is in the
    // mark's `others`: the live update waits on it as a non-trade, so the drain stops it. A real trade is not listed.
    const mission = [run(['Abracadickra'], { trade: true }), run(['Trader'], { trade: true })];
    expect(drainStopAccounts({ ...mark(now - DRAIN_STOP_MS), others: ['abracadickra'] }, now, mission, [])).toEqual(['Abracadickra']);
    expect(drainStopAccounts(mark(now - DRAIN_STOP_MS), now, mission, [])).toEqual([]);
});
test('a drain stop clears once its run has ended, and no other stop text is touched', async () => {
    const { clearDrainStops, SWARM_STOP } = await import('../packages/fleet/src/swarm');
    const { mkdtempSync, writeFileSync, existsSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'drain-stop-'));
    try {
        writeFileSync(join(dir, 'stop-Ended'), `${SWARM_STOP.drain}\n`);
        writeFileSync(join(dir, 'stop-Running'), SWARM_STOP.drain);
        writeFileSync(join(dir, 'stop-Owner'), 'owner stop: hold for review');
        writeFileSync(join(dir, 'stop-Removed'), SWARM_STOP.removed);
        expect(clearDrainStops([dir, join(dir, 'missing')], new Set(['running']))).toEqual(['Ended']);
        expect(['Ended', 'Running', 'Owner', 'Removed'].map(a => existsSync(join(dir, `stop-${a}`)))).toEqual([false, true, true, true]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('host pool eligibility, selection, release pinning, and reduced attach admission reserve', async () => {
    const { canUseHostPool, selectHostPool, poolCommand, POOL_ATTACH_BUDGET_GB, START_BUDGET_GB, POOL_MAX_BOTS, POOL_MAX_LAUNCHES } = await import('../packages/fleet/src/swarm');
    const parseOk = (j: Job) => { const p = parseJob(j); if ('error' in p) throw Error(p.error); return p; };
    const brainSkiller = parseOk({ account: 'Nockitoff', script: 'scripts/aio-skiller.ts', args: ['gather', 'mining'], enabled: true, repeat: true });
    const brainChain = parseOk({ account: 'BoneToPick', script: 'scripts/chain.ts', args: ['scripts/aio-market.ts ge-buy'], enabled: true, repeat: true });
    const standing = parseOk({ account: 'Nockitoff', script: 'scripts/goldfarm.ts', standing: true, enabled: true });
    const staticHost = parseOk({ accounts: ['A', 'B'], host: true, script: 'scripts/goldfarm.ts', enabled: true });
    const orchestrate = parseOk({ accounts: ['A', 'B'], orchestrate: true, script: 'scripts/handoff-inputs.ts', enabled: true });
    const pvp = parseOk({ account: 'Nockitoff', script: 'scripts/aio-pvp.ts', args: ['roam'], enabled: true });
    const protectedAcct = parseOk({ account: 'haggis', script: 'scripts/aio-skiller.ts', enabled: true });
    const specialistAcct = parseOk({ account: 'TipMyShaft', script: 'scripts/aio-skiller.ts', enabled: true });
    const liveRunner = parseOk({ account: 'IronKilt', script: 'scripts/ironman-live-run/live-runner.ts', args: ['--account', 'IronKilt'], maxRestarts: 0, enabled: true, repeat: false });

    expect(canUseHostPool(brainSkiller, {})).toBe(true);
    expect(canUseHostPool(brainChain, {})).toBe(true);
    expect(canUseHostPool(brainSkiller, { SWARM_HOST_POOL: '0' })).toBe(false);
    expect(canUseHostPool(standing, {})).toBe(false);
    expect(canUseHostPool(staticHost, {})).toBe(false);
    expect(canUseHostPool(orchestrate, {})).toBe(false);
    expect(canUseHostPool(pvp, {})).toBe(false);
    expect(canUseHostPool(protectedAcct, {})).toBe(false);
    expect(canUseHostPool(specialistAcct, {})).toBe(false);
    // A pool host's argv shadows the live runner's per-step argv: plan-02 read '--pool' as the account.
    expect(canUseHostPool(liveRunner, {})).toBe(false);

    // Pool selection packs fullest matching-source live pool, ignoring draining, full, dead, or stale-source pools.
    const slots = [
        { id: 'stale-src', pid: 1, started: 1, source: 'old-rev', launches: 1, draining: false },
        { id: 'draining', pid: 2, started: 1, source: 'rev-2', launches: 1, draining: true },
        { id: 'full', pid: 3, started: 1, source: 'rev-2', launches: 8, draining: false },
        { id: 'sparse', pid: 4, started: 1, source: 'rev-2', launches: 2, draining: false },
        { id: 'dense', pid: 5, started: 1, source: 'rev-2', launches: 5, draining: false },
        { id: 'maxed-launches', pid: 6, started: 1, source: 'rev-2', launches: POOL_MAX_LAUNCHES, draining: false },
    ];
    const activeByPool: Record<string, number> = { 'stale-src': 3, draining: 2, full: POOL_MAX_BOTS, sparse: 1, dense: POOL_MAX_BOTS - 1, 'maxed-launches': 6 };
    const picked = selectHostPool(slots, id => activeByPool[id] ?? 0, () => true, 'rev-2');
    expect(picked?.id).toBe('dense');
    expect(selectHostPool(slots, id => activeByPool[id] ?? 0, () => true, 'rev-3')).toBeNull();

    // poolCommand uses supervise-host.ts --pool without --smol
    expect(poolCommand('pool-x', 'rev-2').slice(0, 4)).toEqual(['bun', 'packages/practice/src/supervise-host.ts', '--pool', 'pool-x']);

    // Attaching to an existing host pool reserves POOL_ATTACH_BUDGET_GB instead of a full START_BUDGET_GB process heap.
    const now = 100_000;
    const attachUnits = POOL_ATTACH_BUDGET_GB / START_BUDGET_GB;
    expect(startReserve(brainSkiller, 1, true)).toBeCloseTo(attachUnits, 6);
    expect(startReserve(brainSkiller, 1, false)).toBe(1);
    expect(pendingStartupCount([
        { started: now - 1000, accounts: ['A'], poolAttached: false },
        { started: now - 500, accounts: ['B'], poolAttached: true },
        { started: now - 200, accounts: ['C'], poolAttached: true },
    ], now)).toBeCloseTo(1 + 2 * attachUnits, 6);
    const attached = admissionDecision({ running: 10, external: 0, starting: 1, startingReserve: startReserve(brainSkiller, 1, true), pending: 0, freeGB: FREE_FLOOR_GB + 0.1, minFreeGB: 0, maxBots: 25 });
    expect(attached.allowed).toBe(true);
    expect(attached.reserveGB).toBeCloseTo(POOL_ATTACH_BUDGET_GB, 6);
    const standalone = admissionDecision({ running: 10, external: 0, starting: 1, startingReserve: startReserve(brainSkiller, 1, false), pending: 0, freeGB: FREE_FLOOR_GB + 0.1, minFreeGB: 0, maxBots: 25 });
    expect(standalone.allowed).toBe(false);
    expect(standalone.reason).toBe('memory');
    // The 4 GiB RAM floor remains inviolate even for pool attaches.
    const belowFloor = admissionDecision({ running: 10, external: 0, starting: 1, startingReserve: startReserve(brainSkiller, 1, true), pending: 0, freeGB: FREE_FLOOR_GB, minFreeGB: 0, maxBots: 25 });
    expect(belowFloor.allowed).toBe(false);
    expect(belowFloor.reason).toBe('memory');

    // Empty pools enter drain halfway through POOL_IDLE_EXIT_MS so attaches cannot race pool idle shutdown.
    const { poolIdleExpired, POOL_IDLE_DRAIN_MS } = await import('../packages/fleet/src/swarm');
    const idleSlot = { id: 'idle-1', pid: 9, started: 1000, source: 'rev-2', launches: 1, draining: false } as {
        id: string; pid: number; started: number; source: string; launches: number; draining: boolean; idleSince?: number;
    };
    expect(poolIdleExpired(idleSlot, 1, 10_000)).toBe(false);
    expect(idleSlot.idleSince).toBeUndefined();
    expect(poolIdleExpired(idleSlot, 0, 10_000)).toBe(false);
    expect(idleSlot.idleSince).toBe(10_000);
    // Still selectable while well inside the drain margin.
    expect(selectHostPool([idleSlot], () => 0, () => true, 'rev-2', POOL_MAX_BOTS, POOL_MAX_LAUNCHES, 10_000 + POOL_IDLE_DRAIN_MS - 1)?.id).toBe('idle-1');
    // Refused once idle reaches POOL_IDLE_DRAIN_MS, and poolIdleExpired triggers drainPool.
    expect(selectHostPool([idleSlot], () => 0, () => true, 'rev-2', POOL_MAX_BOTS, POOL_MAX_LAUNCHES, 10_000 + POOL_IDLE_DRAIN_MS)).toBeNull();
    expect(poolIdleExpired(idleSlot, 0, 10_000 + POOL_IDLE_DRAIN_MS)).toBe(true);
    // Becoming active clears idleSince.
    expect(poolIdleExpired(idleSlot, 1, 10_000 + POOL_IDLE_DRAIN_MS + 100)).toBe(false);
    expect(idleSlot.idleSince).toBeUndefined();

    // Swarm worker spawns enable ROUTE_SERVICE=1 unless explicitly disabled with ROUTE_SERVICE=0.
    const { workerRouteServiceEnv } = await import('../packages/fleet/src/swarm');
    expect(workerRouteServiceEnv({})).toEqual({ ROUTE_SERVICE: '1' });
    expect(workerRouteServiceEnv({ ROUTE_SERVICE: '0' })).toEqual({ ROUTE_SERVICE: '0' });
    expect(workerRouteServiceEnv({ ROUTE_SERVICE: '1' }, { ROUTE_SERVICE: '0' })).toEqual({ ROUTE_SERVICE: '0' });
    expect(workerRouteServiceEnv({ ROUTE_SERVICE: '0' }, { ROUTE_SERVICE: '1' })).toEqual({ ROUTE_SERVICE: '1' });
    expect(supervisorCommand(brainSkiller, ['Alice']).slice(0, 2)).toEqual(['bun', '--smol']);

    // F-07: integer pendingStarts and exact MB-derived pendingReserveGB avoid IEEE-754 drift across 15 pooled starts.
    const { pendingStartupStats } = await import('../packages/fleet/src/swarm');
    const pooled15 = Array.from({ length: 15 }, (_, i) => ({ started: now - 500, accounts: [`PoolBot${i}`], poolAttached: true }));
    const stats = pendingStartupStats(pooled15, now);
    expect(stats.pendingStarts).toBe(15);
    expect(stats.pendingReserveMB).toBe(375);
    expect(stats.pendingReserveGB).toBe(0.375);
    expect(stats.pendingStartupUnits).toBe(1.5);
});
test('a drain run is an Ironman run only when its job runs the Ironman live runner', async () => {
    const { ironmanJobAccount } = await import('../packages/core/src/worker-release');
    expect(ironmanJobAccount({ script: 'scripts/ironman-live-run/live-runner.ts', args: ['--account', 'IronKilt', '--resume'] })).toBe('IronKilt');
    expect(ironmanJobAccount({ script: 'scripts\\ironman-live-run\\live-runner.ts', account: 'HaggisIron' })).toBe('HaggisIron');
    expect(ironmanJobAccount({ script: 'scripts/aio-logistics.ts', account: 'Trader' })).toBeNull();
});

test('a protected Iron Man account starts only its live-runner job (MoreHaggis got a Fleet Brain walk job)', () => {
    const pick = (script: string) => holdCandidates({ start: ['MoreHaggis', 'Packhorse'], blocked: {} }, script, []);
    const walk = pick('scripts/aio-logistics.ts');
    expect(walk.start).toEqual(['Packhorse']);
    expect(walk.blocked.MoreHaggis).toBe('refused: Iron Man account MoreHaggis runs only the Iron Man live-runner');
    for (const name of ['HaggisIron', 'IronKilt']) {
        expect(holdCandidates({ start: [name], blocked: {} }, 'scripts/fleet-trade.ts', []).start).toEqual([]);
    }
    expect(pick('scripts/ironman-live-run/live-runner.ts').start).toEqual(['MoreHaggis', 'Packhorse']);
    expect(pick('.\\scripts\\ironman-live-run\\live-runner.ts').start).toEqual(['MoreHaggis', 'Packhorse']);
});

test('the swarm starts no job on an Iron Man partner (Fleet Brain started a flax job on mmtha0205)', async () => {
    const { ironmanPartners } = await import('../packages/core/src/ironman-accounts');
    const partners = ironmanPartners({ jobs: [{ account: 'MoreHaggis', script: 'scripts/ironman-live-run/live-runner.ts', enabled: true,
        args: ['--account', 'MoreHaggis', '--alt', 'Mightyrod', '--arrav-alt', 'mmtha0205', '--ready-only'] }] });
    const pick = (script: string) => holdCandidates({ start: ['mmtha0205', 'Mightyrod', 'Packhorse'], blocked: {} }, script, [], a => partners.get(a.toLowerCase()));
    const flax = pick('scripts/aio-skiller.ts');
    expect(flax.start).toEqual(['Packhorse']);
    expect(flax.blocked.mmtha0205).toBe('refused: mmtha0205 is the Iron Man partner of MoreHaggis; only that live-runner logs it in');
    expect(flax.blocked.Mightyrod).toContain('Iron Man partner of MoreHaggis');
    expect(pick('scripts/fleet-trade.ts').start).toEqual(['Packhorse']);
    // With no partner lookup, the rule is as before.
    expect(holdCandidates({ start: ['mmtha0205'], blocked: {} }, 'scripts/aio-skiller.ts', []).start).toEqual(['mmtha0205']);
});
