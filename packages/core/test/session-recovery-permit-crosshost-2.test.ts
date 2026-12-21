import {afterAll,beforeAll,test,expect,spyOn} from 'bun:test';
import {appendFileSync,cpSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import * as childProcess from 'node:child_process';
import {hostname} from 'node:os';
import {acquireFleetSwarmClaim,readFleetAccountClaim} from '../src/fleet-trade-claim';
import {fleetCheckoutId,fleetGitWindow,commitFleetGitRecord,pushFleetGitRecord,acquireFleetLease,FLEET_LEASE_TTL_MS} from '../src/fleet-lease';
import {RECOVERY_SCRIPT,issueRecoveryPermit,bindRecoveryChild,consumeRecoveryConnection,spendRecoveryConnection,NATIVE_RECOVERY_CHECKS} from '../src/session-recovery-permit';
import {beginSessionAttempt,listAttempts,accountDir,lifecycleOwner} from '../src/session-lifecycle';
import {useScratch} from './recovery-scratch';

const source='a'.repeat(64),now=1793258000000;
const nativeSetTimeout=globalThis.setTimeout,nativeClearTimeout=globalThis.clearTimeout;
const HOST_RECOVERY_MODES=['lifecycle','lease','identity','provenance'] as const;
const TEMPLATE_ENV='HOST_RECOVERY_GIT_TEMPLATE';
const scratch=useScratch();

type GitTemplate={dir:string;bare:string;repo:string};
let ownedTemplate:GitTemplate|undefined;
function gitTemplate():GitTemplate{
 const fromEnv=process.env[TEMPLATE_ENV];
 if(fromEnv)return JSON.parse(fromEnv) as GitTemplate;
 if(!ownedTemplate){
  const dir=scratch('recovery-git-tpl-');
  const bare=join(dir,'origin.git'),repo=join(dir,'repo');
  const g=(cwd:string,...args:string[])=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:'pipe',windowsHide:true});
  g(dir,'init','--template=','--bare',bare);
  mkdirSync(repo,{recursive:true});
  g(repo,'init','--template=');
  // These short-lived repos never need maintenance subprocesses competing with the Git races.
  appendFileSync(join(bare,'config'),'\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
  appendFileSync(join(repo,'.git','config'),'\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
  ownedTemplate={dir,bare,repo};
 }
 return ownedTemplate;
}

function fixture(){
 const base=scratch('recovery-permit-');
 const put=(path:string,value:any)=>{mkdirSync(dirname(join(base,path)),{recursive:true});writeFileSync(join(base,path),JSON.stringify(value));};
 const ref=(path:string)=>({path,sha256:createHash('sha256').update(readFileSync(join(base,path))).digest('hex')});
 put(RECOVERY_SCRIPT,'fixture runner');
 const runnerHash=createHash('sha256').update(readFileSync(join(base,RECOVERY_SCRIPT))).digest('hex');
 put('.practice/live/swarm-owner.json',{pid:process.pid,nonce:'controller',source});
 put('.practice/live/fleet-runs/task-run/recovery.json',{status:'running',runId:'task-run',pid:10,spec:{kind:'run',capability:'shark-supply-order',script:'scripts/new.ts',account:'Rod',sessionRecovery:{account:'Rod',endedAt:100},repairs:[{account:'Rod',endedAt:100}]}});
 put('.practice/live/fleet-runs/task-run/owner.json',{pid:10,runId:'task-run'});
 put('.practice/swarm-repair.json.lease',{pid:10,runId:'task-run',nonce:'one'});
 put('.practice/swarm-deaths.json',{Rod:{at:100,reason:'blocked',revision:JSON.stringify(['scripts/old.ts',false,['rod'],[]])}});
 put('swarm.json',{maxBots:17,minFreeGB:0,jobs:[{account:'Rod',script:'scripts/old.ts',enabled:false}]});
 put('.practice/swarm-state.json',{at:now,controllerPid:process.pid,jobs:[{account:'Rod',state:'disabled'}]});
 put('.practice/deliveries/fixture/cases/raw.log',{observed:'unit fixture bytes, not native evidence'});
 const raw={path:'cases/raw.log',sha256:createHash('sha256').update(readFileSync(join(base,'.practice/deliveries/fixture/cases/raw.log'))).digest('hex')};
 put('.practice/deliveries/fixture/recovery.json',{ok:true,level:'native-controller-recovery',runtimeRevision:source,runnerSha256:runnerHash,
  cases:[{id:'unit',ok:true,level:'native-unit-fixture',evidence:[raw]}],
  checks:Object.fromEntries(NATIVE_RECOVERY_CHECKS.map(k=>[k,{ok:true,level:'native-unit-fixture',cases:['unit'],evidence:[raw]}]))});
 put('.practice/deliveries/fixture/gate.out.log',{unused:true});
 writeFileSync(join(base,'.practice/deliveries/fixture/gate.out.log'),'RECOVERY_NATIVE_PROOF '+JSON.stringify(ref('.practice/deliveries/fixture/recovery.json'))+'\n');
 put('.practice/deliveries/fixture/report.json',{ok:true,stage:'delivered',id:'shark-supply-order',at:now-1,runtimeRevision:source,checks:[{id:'native-session-recovery',phase:'practice',exitCode:0,
  detail:JSON.stringify({stdout:join(base,'.practice/deliveries/fixture/gate.out.log')})}]});
 const request:any={schema:'session-recovery/1',kind:'session-recovery',account:'Rod',server:'localhost:8888',runId:'task-run',nonce:'one',endedAt:100,source,
  qualification:{delivery:ref('.practice/deliveries/fixture/report.json'),proof:ref('.practice/deliveries/fixture/recovery.json')}};
 const options={now:()=>now,matches:(_pid:number,_marker:string)=>true,source:()=>source,capability:(c:unknown)=>c==='shark-supply-order'?source:undefined};
 return {base,put,request,options,runnerHash};
}

function spawnHostFixture(mode:string){
 const tpl=gitTemplate();
 const child=Bun.spawn([process.execPath,'test',import.meta.path,'--test-name-pattern','^qualified cross-host fixture body$'],{cwd:resolve(import.meta.dir,'../../..'),env:{...process.env,HOST_RECOVERY_FIXTURE:'1',HOST_RECOVERY_MODE:mode,FLEET_SIDE:'cloud',[TEMPLATE_ENV]:JSON.stringify(tpl)},stdout:'pipe',stderr:'pipe',windowsHide:true});
 const timer=nativeSetTimeout(()=>{try{child.kill();}catch{}},45000);
 const done=Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]).then(([code,out,err])=>({code,out,err})).finally(()=>nativeClearTimeout(timer));
 return {child,done};
}
const hostFixtures=new Map<string,ReturnType<typeof spawnHostFixture>>();
const prelaunchHostFixtures=process.env.HOST_RECOVERY_FIXTURE!=='1'&&!process.argv.some(a=>a==='-t'||a==='--test-name-pattern'||a.startsWith('--test-name-pattern='));
if(process.env.HOST_RECOVERY_FIXTURE!=='1'){
 beforeAll(()=>{if(prelaunchHostFixtures){gitTemplate();for(const mode of HOST_RECOVERY_MODES)hostFixtures.set(mode,spawnHostFixture(mode));}});
 afterAll(async()=>{
  for(const h of hostFixtures.values())if(h.child.exitCode===null)try{h.child.kill();}catch{}
  await Promise.all([...hostFixtures.values()].map(h=>h.done.catch(()=>{})));
  hostFixtures.clear();
 });
}

if(process.env.HOST_RECOVERY_FIXTURE==='1')test('qualified cross-host fixture body',async()=>{
 const f=fixture();
 const started=performance.now();let fixtureGitCalls=0,fixtureGitMs=0;
 try{
  const tpl=gitTemplate();
  const remote=join(f.base,'private-origin.git');
  cpSync(tpl.bare,remote,{recursive:true});
  cpSync(join(tpl.repo,'.git'),join(f.base,'.git'),{recursive:true});
  appendFileSync(join(f.base,'.git','config'),`\n[remote "origin"]\n\turl = ${remote.replaceAll('\\','/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  // The matrix performs independent Git operations; do not share a spent authority
  // deadline across the whole Windows fixture. Production admission budgets stay unchanged.
  const authority=(args:string[],input?:string)=>{const at=performance.now();fixtureGitCalls++;try{return fleetGitWindow(f.base)(args,input);}finally{fixtureGitMs+=performance.now()-at;}},tree=authority(['hash-object','-w','-t','tree','--stdin'],'');
  // Inspect the actual bare ref directly, including writes from other children.
  // Claims, leases and competing writes still go through real Git pushes.
  const remoteBody=(ref:string)=>authority(['--git-dir',remote,'show','-s',ref.includes('fleet-trade-claim/')?'--format=%b':'--format=%B',ref]);
  const refHeads=new Map<string,string>();
  const refBodies=new Map<string,string>();
  const append=(ref:string,body:unknown,initial=false)=>{
   const prior=initial?undefined:(refHeads.get(ref)??authority(['--git-dir',remote,'rev-parse','--verify',ref]));
   const json=JSON.stringify(body);
   const head=commitFleetGitRecord(authority,prior,tree,(ref.includes('fleet-trade-claim/')?'Fixture claim\n\n':'')+json);
   pushFleetGitRecord(authority,ref,head);
   refHeads.set(ref,head);
   refBodies.set(ref,json);
  };
  const nonce=randomUUID(),old=beginSessionAttempt({account:'Rod',server:'rs-sdk-demo.fly.dev',secret:'unit-fixture'}, {root:join(f.base,'.practice/session-lifecycle'),owner:{...lifecycleOwner(),pid:process.pid,sharedClaimNonce:nonce},now:Date.now});
  old.record('connect-failed','unit fixture; no network');
  const receipt=listAttempts('Rod','rs-sdk-demo.fly.dev',{root:join(f.base,'.practice/session-lifecycle')}).find(a=>a.attemptId===old.attemptId)!.receipt!,at=receipt.createdAt;
  let clock=at+2*FLEET_LEASE_TTL_MS;
  const claim={kind:'swarm',account:'rod',server:'rs-sdk-demo.fly.dev',side:'cloud',checkout:fleetCheckoutId(f.base),host:'previous-runtime',pid:process.pid,nonce,phase:'held',at:at-1};
  append('refs/heads/fleet-trade-claim/rod',claim,true);
  const oldLease={side:'cloud',host:claim.host,holder:claim.checkout,epoch:randomUUID(),pid:process.pid,at:at-1};append('refs/heads/fleet-lease/cloud',oldLease,true);
  const lease=acquireFleetLease(f.base,'cloud',()=>clock);expect(lease.allows()).toBe(true);
  f.request.server=claim.server;f.request.endedAt=receipt.updatedAt+5;
  const recoveryPath='.practice/live/fleet-runs/task-run/recovery.json';
  const rec=JSON.parse(readFileSync(join(f.base,recoveryPath),'utf8'));rec.spec.repairs[0].endedAt=f.request.endedAt;rec.spec.sessionRecovery.endedAt=f.request.endedAt;f.put(recoveryPath,rec);
  f.put('.practice/swarm-deaths.json',{Rod:{at:f.request.endedAt,reason:'blocked'}});f.put('.practice/swarm-state.json',{at:clock,controllerPid:process.pid,jobs:[{account:'Rod',state:'disabled'}]});
  const reportPath=join(f.base,'.practice/deliveries/fixture/report.json'),report=JSON.parse(readFileSync(reportPath,'utf8'));report.at=clock-1;writeFileSync(reportPath,JSON.stringify(report));f.request.qualification.delivery.sha256=createHash('sha256').update(readFileSync(reportPath)).digest('hex');
  const options={...f.options,now:()=>clock,pidAlive:()=>false};
  issueRecoveryPermit(f.request,f.base,options);bindRecoveryChild(f.request,process.pid,f.base,options);
  const {admission}=consumeRecoveryConnection(f.request,f.base,options);spendRecoveryConnection(admission,f.request);
  const mode=process.env.HOST_RECOVERY_MODE??'';
  const recovery={recover:true,admission,now:()=>clock,ownerAlive:()=>{throw Error('must not inspect a remote PID on the new host');}};
  const target={account:'Rod',server:claim.server,side:'cloud'},claimRef='refs/heads/fleet-trade-claim/rod',leaseRef='refs/heads/fleet-lease/cloud';
  const body=remoteBody;
  const pointer=join(accountDir('Rod',claim.server,join(f.base,'.practice/session-lifecycle')),'latest.json');
  const originalPointer=readFileSync(pointer);
  const deny=(action:()=>unknown)=>{const heldBody=refBodies.get(claimRef)!,latest=readFileSync(pointer);expect(action).toThrow();expect(body(claimRef)).toBe(heldBody);expect(readFileSync(pointer)).toEqual(latest);};
  if(mode==='identity')for(const change of [{checkout:randomUUID()},{side:'local'},{nonce:randomUUID()},{pid:claim.pid+1}]){
   append(claimRef,{...claim,...change});deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));
  }
  if(mode==='provenance'){
   for(const change of [{host:'unknown-runtime'},{kind:undefined,orderId:'held-order',role:'from'}]){
    append(claimRef,{...claim,...change});deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));
   }
   append(claimRef,claim);
   const newer=beginSessionAttempt({account:'Rod',server:claim.server,secret:'unit-fixture'},{root:join(f.base,'.practice/session-lifecycle'),now:()=>clock,owner:{...lifecycleOwner(),pid:claim.pid,sharedClaimNonce:claim.nonce}});
   deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));writeFileSync(pointer,originalPointer);rmSync(join(dirname(pointer),'attempts',newer.attemptId+'.json'));
   const oldReceipt=join(dirname(pointer),'attempts',old.attemptId+'.json'),originalReceipt=readFileSync(oldReceipt),changed=JSON.parse(originalReceipt.toString());changed.owner.pid++;writeFileSync(oldReceipt,JSON.stringify(changed));
   deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));writeFileSync(oldReceipt,originalReceipt);
  }
  if(mode==='lease'){
   // Run checks that require currentLease at the tip first so later lease mutations need no intermediate restore pushes.
   refHeads.delete(leaseRef);
   const currentLease=JSON.parse(body(leaseRef)),fence=join(f.base,'.practice/fleet-controller-fence.json'),originalFence=readFileSync(fence);
   writeFileSync(fence,JSON.stringify({holder:'cloud:'+randomUUID(),until:clock+10000}));deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));writeFileSync(fence,originalFence);
   clock+=150001;f.put('.practice/swarm-state.json',{at:clock,controllerPid:process.pid,jobs:[{account:'Rod',state:'disabled'}]});deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));clock-=150001;f.put('.practice/swarm-state.json',{at:clock,controllerPid:process.pid,jobs:[{account:'Rod',state:'disabled'}]});
   append(leaseRef,{...currentLease,at:clock-FLEET_LEASE_TTL_MS-1});deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));
   append(leaseRef,{...currentLease,epoch:oldLease.epoch});writeFileSync(fence,JSON.stringify({...JSON.parse(originalFence.toString()),holder:'cloud:'+oldLease.epoch}));deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));writeFileSync(fence,originalFence);
   append(leaseRef,{...oldLease,at:clock-1});append(leaseRef,currentLease);deny(()=>acquireFleetSwarmClaim(f.base,target,recovery));
  }
  if(mode==='lifecycle'){
   const before=refBodies.get(claimRef)!,held=acquireFleetSwarmClaim(f.base,target,recovery);
   expect(held.nonce).not.toBe(claim.nonce);expect(readFleetAccountClaim(f.base,target)?.host).toBe(hostname());
   held.abortBeforeNetwork();expect(body(claimRef)).toBe(before);
   const completed=acquireFleetSwarmClaim(f.base,target,recovery);expect(()=>completed.releaseAfterLogout(old.attemptId)).toThrow('exact logout');completed.armNetwork();
   const next=beginSessionAttempt({account:'Rod',server:claim.server,secret:'unit-fixture'},{root:join(f.base,'.practice/session-lifecycle'),now:()=>clock,owner:{...lifecycleOwner(),pid:process.pid,sharedClaimNonce:completed.nonce}});
   next.record('ready');next.record('ended','logged-out');completed.releaseAfterLogout(next.attemptId);expect(readFleetAccountClaim(f.base,target)?.phase).toBe('released');
   writeFileSync(pointer,originalPointer);rmSync(join(dirname(pointer),'attempts',next.attemptId+'.json'));refHeads.delete(claimRef);append(claimRef,claim);
   const native=childProcess.execFileSync,competing={...claim,nonce:randomUUID()};let raced=false;
   const race=spyOn(childProcess,'execFileSync').mockImplementation(((file:any,args:any,options:any)=>{
    if(!raced&&file==='git'&&args?.includes('push')&&args.some((a:string)=>a.endsWith(':'+claimRef))){raced=true;append(claimRef,competing);}
    return native(file,args,options);
   }) as any);
   try{expect(()=>acquireFleetSwarmClaim(f.base,target,recovery)).toThrow();expect(raced).toBe(true);}finally{race.mockRestore();}
   expect(readFleetAccountClaim(f.base,target)?.nonce).toBe(competing.nonce);
  }
  expect(['identity','provenance','lease','lifecycle']).toContain(mode);
  console.log('QUALIFIED_HOST_FIXTURE_PASS '+mode);
 }finally{if(process.env.HOST_RECOVERY_PROFILE==='1')console.log('HOST_RECOVERY_PROFILE '+JSON.stringify({mode:process.env.HOST_RECOVERY_MODE,fixtureGitCalls,fixtureGitMs,wallMs:performance.now()-started}));rmSync(f.base,{recursive:true,force:true});}
},30000);

if(process.env.HOST_RECOVERY_FIXTURE!=='1')for(const mode of HOST_RECOVERY_MODES)test.concurrent('qualified cross-host recovery '+mode,async()=>{
 const handle=hostFixtures.get(mode)??spawnHostFixture(mode);
 hostFixtures.delete(mode);
 const {code,out,err}=await handle.done;
 expect({code,output:code?out+err:''}).toEqual({code:0,output:''});
 if(code===0)console.log(out.trim());
},45000);
