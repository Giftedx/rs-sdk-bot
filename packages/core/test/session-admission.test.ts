import {test,expect} from 'bun:test';
import {mkdtempSync,mkdirSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PID_START_SLACK_MS,bootedAt} from '../src/proc';
import {beginSessionAttempt,lifecycleOwner} from '../src/session-lifecycle';
import {SERVER_SESSION_DROP_MS,SessionAdmissionError,deadProtectedIronmanSession,isReclaimableProtectedIronmanReason,liveAccountServer,liveLogoutRef,readAdmissionStatus,withSessionAdmission} from '../src/session-admission';
const server='rs-sdk-demo.fly.dev';
function fixture(){
 const base=mkdtempSync(join(tmpdir(),'launch-session-')),root=join(base,'.practice/session-lifecycle');
 mkdirSync(join(base,'.practice/status'),{recursive:true});
 return {base,attempt:(account:string,owner:Partial<ReturnType<typeof lifecycleOwner>>={})=>beginSessionAttempt({account,server},{root,owner:{...lifecycleOwner(),...owner}}),
  status:(account:string,value:any)=>writeFileSync(join(base,'.practice/status',account+'.json'),JSON.stringify({name:account,server,...value}))};
}
test('launch rereads the latest producer after earlier admission and never invokes spawn on a partial connection',()=>{
 const f=fixture();let launches=0;
 const old=f.attempt('Rod');old.record('ended','logged-out');
 expect(withSessionAdmission(['Rod'],f.base,()=>++launches)).toBe(1);
 const partial=f.attempt('Rod');old.record('closed');
 expect(()=>withSessionAdmission(['Rod'],f.base,()=>++launches)).toThrow('not confirmed');
 expect(launches).toBe(1);
 partial.record('ended','logged-out');
 expect(withSessionAdmission(['Rod'],f.base,()=>++launches)).toBe(2);
});
test('one unresolved hosted or composed participant keeps the whole spawn offline',()=>{
 const f=fixture();let launches=0;f.attempt('Rod').record('ended','logged-out');f.attempt('Partner');
 for(const accounts of [['Rod','Partner'],['Partner','Rod']])expect(()=>withSessionAdmission(accounts,f.base,()=>++launches)).toThrow('not confirmed');
 expect(launches).toBe(0);
});
test('historical live status and newer crossed status refuse; a fresh identity can launch',()=>{
 const f=fixture();let launches=0;
 expect(withSessionAdmission(['Fresh'],f.base,()=>++launches)).toBe(1);
 f.status('Old',{result:'ok'});expect(()=>withSessionAdmission(['Old'],f.base,()=>++launches)).toThrow('legacy');
 f.attempt('Rod').record('ended','logged-out');f.status('Rod',{started:Date.now()+10000,sessionAttemptId:'other'});
 expect(()=>withSessionAdmission(['Rod'],f.base,()=>++launches)).toThrow('not covered');expect(launches).toBe(1);
 f.status('Rod',{at:Date.now()+10000,result:''});expect(()=>withSessionAdmission(['Rod'],f.base,()=>++launches)).toThrow('not covered');expect(launches).toBe(1);
});

// Receipt details as inprocess.ts connectFailedDetail writes them.
const SOCKET_NEVER_OPENED='[object WebSocket] http=[{"url":"https://rs-sdk-demo.fly.dev/api/version","status":200,"ms":80}]';
const CACHE_REQUEST_REFUSED='Error: lite: GET https://rs-sdk-demo.fly.dev/crc failed with 502 http=[{"url":"https://rs-sdk-demo.fly.dev/crc","status":502,"ms":40}]';
const dead=()=>false,alive=()=>true,AGED=201_000;
function afterLogout(account:string,...details:string[]){
 const f=fixture(),confirmed=f.attempt(account);
 confirmed.record('connected');confirmed.record('ready');confirmed.record('ended','logged-out');
 for(const detail of details)f.attempt(account).record('connect-failed',detail);
 return{f,confirmed};
}
test('dead attempts that ended before the game socket opened admit on the prior logout proof',()=>{
 const {f,confirmed}=afterLogout('DeadFail',SOCKET_NEVER_OPENED,CACHE_REQUEST_REFUSED);
 // While the owner pid appears alive, launch stays blocked.
 expect(()=>liveLogoutRef('DeadFail',f.base,false,Date.now()+AGED,alive)).toThrow('not confirmed');
 // A failure younger than the server's 200 s session drop stays blocked.
 expect(()=>liveLogoutRef('DeadFail',f.base,false,Date.now()+60_000,dead)).toThrow('not confirmed');
 expect(liveLogoutRef('DeadFail',f.base,false,Date.now()+AGED,dead)).toEqual({kind:'producer',attemptId:confirmed.attemptId});
 // A newer uncovered status after the confirmed logout still refuses.
 f.status('DeadFail',{at:Date.now()+10000,result:''});
 expect(()=>liveLogoutRef('DeadFail',f.base,false,Date.now()+AGED,dead)).toThrow('not covered');
});

test('a dead attempt that failed after its login block was sent keeps the account held',()=>{
 for(const detail of ['LoginError: Account already logged in http=[{"url":"https://rs-sdk-demo.fly.dev/crc","status":200,"ms":40}]',
  'TimeoutError: The operation timed out','LoginError: Login rejected (-1)','LoginError: Login server offline http=[]','no packet observer','ECONNREFUSED']){
  const {f}=afterLogout('SentLogin',detail);
  expect(()=>liveLogoutRef('SentLogin',f.base,false,Date.now()+AGED,dead)).toThrow('not confirmed');
 }
 // One unproved attempt among proved ones holds the account.
 const {f}=afterLogout('SentLogin',SOCKET_NEVER_OPENED,'LoginError: Account already logged in',SOCKET_NEVER_OPENED);
 expect(()=>liveLogoutRef('SentLogin',f.base,false,Date.now()+AGED,dead)).toThrow('not confirmed');
});

test('a repair never takes the older logout: the controller refuses a proof that a newer attempt supersedes',()=>{
 const {f}=afterLogout('Repair',SOCKET_NEVER_OPENED);
 expect(()=>liveLogoutRef('Repair',f.base,true,Date.now()+AGED,dead)).toThrow('not confirmed');
});

test('dead pre-connect failures after a disconnected session remain unconfirmed',()=>{
 const f=fixture();
 const disc=f.attempt('DiscPrev');
 disc.record('connected');
 disc.record('ended','disconnected');
 const fail=f.attempt('DiscPrev');
 fail.record('connect-failed',SOCKET_NEVER_OPENED);
 for(const required of [true,false])expect(()=>liveLogoutRef('DiscPrev',f.base,required,Date.now()+AGED,dead)).toThrow('not confirmed');
});

// The IronKilt receipt after the server stopped answering: the /crc request of the cache load threw before any socket.
const CRC_FETCH_REFUSED='TypeError: ECONNREFUSED: Unable to connect http=[{"url":"rs-sdk.maxbittker.com/api/version","status":200,"length":"16","ms":2782},{"url":"rs-sdk.maxbittker.com/crc","error":"TypeError: ECONNREFUSED: Unable to connect","ms":40319}]';
test('a bootstrap request that threw before the game socket counts as a dead pre-connect failure',()=>{
 const {f,confirmed}=afterLogout('CrcFail',CRC_FETCH_REFUSED);
 expect(liveLogoutRef('CrcFail',f.base,false,Date.now()+AGED,dead)).toEqual({kind:'producer',attemptId:confirmed.attemptId});
 // The thrown error must be the last observed request's error: a request that answered, a different error, a cut
 // request list and a request with no address prove nothing about the socket.
 for(const detail of [
  'TypeError: ECONNREFUSED: Unable to connect http=[{"url":"rs-sdk.maxbittker.com/crc","status":200,"ms":40}]',
  'TypeError: ECONNREFUSED: Unable to connect http=[{"url":"rs-sdk.maxbittker.com/crc","error":"TypeError: fetch failed","ms":40}]',
  'TypeError: ECONNREFUSED: Unable to connect http=[{"url":"rs-sdk.maxbittker.com/crc","error":"TypeError: ECONNREFUSED: Unable to connect"',
  'TypeError: ECONNREFUSED: Unable to connect http=[{"url":null,"error":"TypeError: ECONNREFUSED: Unable to connect","ms":40}]',
  'TypeError: ECONNREFUSED: Unable to connect http=[]']){
  const held=afterLogout('CrcHeld',detail);
  expect(()=>liveLogoutRef('CrcHeld',held.f.base,false,Date.now()+AGED,dead)).toThrow('not confirmed');
 }
});

test('a live Ironman start admits a dropped session under dead pre-connect failures; nothing else does',()=>{
 const dropped=(account:string,...details:string[])=>{
  const f=fixture(),drop=f.attempt(account);
  drop.record('connected');drop.record('ready');drop.record('ended','disconnected');
  for(const detail of details)f.attempt(account).record('connect-failed',detail);
  return{f,drop};
 };
 const {f,drop}=dropped('KiltDrop',CRC_FETCH_REFUSED,SOCKET_NEVER_OPENED);
 const ref={kind:'producer' as const,attemptId:drop.attemptId};
 expect(liveLogoutRef('KiltDrop',f.base,false,Date.now()+AGED,dead,{dropped:true})).toEqual(ref);
 // The default start and a repair keep it held.
 for(const required of [true,false])expect(()=>liveLogoutRef('KiltDrop',f.base,required,Date.now()+AGED,dead)).toThrow('not confirmed');
 expect(()=>liveLogoutRef('KiltDrop',f.base,true,Date.now()+AGED,dead,{dropped:true})).toThrow('not confirmed');
 // The same safety conditions as after a logout: a live owner, a failure younger than the server's session drop.
 expect(()=>liveLogoutRef('KiltDrop',f.base,false,Date.now()+AGED,alive,{dropped:true})).toThrow('not confirmed');
 expect(()=>liveLogoutRef('KiltDrop',f.base,false,Date.now()+60_000,dead,{dropped:true})).toThrow('not confirmed');
 // A status newer than the dropped session that it does not cover refuses.
 f.status('KiltDrop',{started:Date.now()+10_000,sessionAttemptId:'other'});
 expect(()=>liveLogoutRef('KiltDrop',f.base,false,Date.now()+AGED,dead,{dropped:true})).toThrow('not covered');
 // An attempt that sent its login block, an open session and an unknown end below the failures stay held.
 const sent=dropped('KiltSent',SOCKET_NEVER_OPENED,'LoginError: Account already logged in',CRC_FETCH_REFUSED);
 expect(()=>liveLogoutRef('KiltSent',sent.f.base,false,Date.now()+AGED,dead,{dropped:true})).toThrow('not confirmed');
 for(const end of [undefined,'timeout']){
  const g=fixture(),open=g.attempt('KiltOpen');open.record('connected');
  if(end)open.record('ended',end);
  g.attempt('KiltOpen').record('connect-failed',CRC_FETCH_REFUSED);
  expect(()=>liveLogoutRef('KiltOpen',g.base,false,Date.now()+AGED,dead,{dropped:true})).toThrow('not confirmed');
 }
});

// Live HaggisIron logs in to rs-sdk.maxbittker.com (its bot.env SERVER), so its receipts and status rows sit under that
// name. A read under LIVE_SERVER found none of them and admitted every start with no check.
test('admission reads the receipts and status of the server that the account logs in to',()=>{
 const f=fixture(),dial='rs-sdk.maxbittker.com';
 const botEnv=(account:string,server:string)=>{
  const dir=join(f.base,'vendor','rs-sdk','bots',account);
  mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'bot.env'),'SERVER='+server+'\n');
 };
 const root=join(f.base,'.practice/session-lifecycle');
 botEnv('Hag',dial);botEnv('Local','localhost:8888');
 expect(liveAccountServer('Hag',f.base)).toBe(dial);
 // A practice server, an unknown host and a missing bot.env read under LIVE_SERVER.
 expect(liveAccountServer('Local',f.base)).toBe(server);
 botEnv('Elsewhere','example.org');expect(liveAccountServer('Elsewhere',f.base)).toBe(server);
 expect(liveAccountServer('NoEnv',f.base)).toBe(server);
 // An open session on the account's own server refuses every start; a dropped one admits only a live Ironman start.
 const open=beginSessionAttempt({account:'Hag',server:dial},{root});open.record('connected');open.record('ready');
 expect(()=>liveLogoutRef('Hag',f.base,false,Date.now(),dead,{dropped:true})).toThrow('account logout is not confirmed: Hag session active');
 open.record('ended','disconnected');
 expect(()=>liveLogoutRef('Hag',f.base,false,Date.now(),dead)).toThrow('not confirmed');
 expect(liveLogoutRef('Hag',f.base,false,Date.now(),dead,{dropped:true})).toEqual({kind:'producer',attemptId:open.attemptId});
 // Its status row names the dial host: a newer uncovered row refuses.
 const logged=beginSessionAttempt({account:'Hag',server:dial},{root});logged.record('connected');logged.record('ended','logged-out');
 expect(liveLogoutRef('Hag',f.base,false,Date.now(),dead)).toEqual({kind:'producer',attemptId:logged.attemptId});
 writeFileSync(join(f.base,'.practice/status','Hag.json'),JSON.stringify({name:'Hag',server:dial,started:Date.now()+10_000,sessionAttemptId:'other'}));
 expect(()=>liveLogoutRef('Hag',f.base,false,Date.now(),dead)).toThrow('not covered');
});

test('an admission refusal names its account and keeps the text of the refusal',()=>{
 const f=fixture();let launches=0;
 f.attempt('Rod').record('connect-failed','LoginError: Account already logged in');
 let caught:unknown;
 try{withSessionAdmission(['Rod'],f.base,()=>++launches);}catch(e){caught=e;}
 expect(caught).toBeInstanceOf(SessionAdmissionError);
 expect((caught as SessionAdmissionError).account).toBe('Rod');
 expect(String(caught)).toBe('Error: account logout is not confirmed: Rod connect failed without an observed end');
 expect(launches).toBe(0);
});

test('live admission reads producer proofs and status rows from .practice/live without legacy directories',()=>{
 const base=mkdtempSync(join(tmpdir(),'launch-session-live-'));
 const liveLifecycle=join(base,'.practice','live','session-lifecycle');
 const liveStatusDir=join(base,'.practice','live','status');
 mkdirSync(liveStatusDir,{recursive:true});
 const attempt=beginSessionAttempt({account:'LiveRod',server},{root:liveLifecycle});
 attempt.record('connected');
 attempt.record('ended','logged-out');
 expect(liveLogoutRef('LiveRod',base)).toEqual({kind:'producer',attemptId:attempt.attemptId});
 writeFileSync(join(liveStatusDir,'LiveRod.json'),JSON.stringify({name:'LiveRod',server,at:Date.now()+10_000,result:''}));
 expect(()=>liveLogoutRef('LiveRod',base)).toThrow('not covered');
});

test('only a start that asks for it admits a session that the server dropped; every other held proof stays held',()=>{
 const f=fixture();let launches=0;
 const drop=f.attempt('Dropped');drop.record('connected');drop.record('ended','disconnected');
 // The default start, a repair and the trade and live-update readers keep a dropped session held.
 for(const required of [true,false])expect(()=>liveLogoutRef('Dropped',f.base,required,Date.now(),dead)).toThrow('account logout is not confirmed: Dropped ended disconnected');
 expect(()=>withSessionAdmission(['Dropped'],f.base,()=>++launches)).toThrow('not confirmed');
 expect(launches).toBe(0);
 expect(liveLogoutRef('Dropped',f.base,false,Date.now(),dead,{dropped:true})).toEqual({kind:'producer',attemptId:drop.attemptId});
 expect(withSessionAdmission(['Dropped'],f.base,()=>++launches,{dropped:true})).toBe(1);
 // An open session, a failed connect and an unknown end stay held for the session recovery.
 const open=f.attempt('Open');open.record('connected');
 const failed=f.attempt('Failed');failed.record('connect-failed','LoginError: Account already logged in');
 f.attempt('Unknown');
 for(const account of ['Open','Failed','Unknown'])expect(()=>withSessionAdmission([account],f.base,()=>++launches,{dropped:true})).toThrow('not confirmed');
 expect(launches).toBe(1);
});

// The session of another machine: a pid that is dead here proves nothing about it, so the whole wait is due.
const ELSEWHERE={machine:'other-pc/win32'};
test('deadProtectedIronmanSession admits a protected Iron Man session of another machine only past SERVER_SESSION_DROP_MS with a dead owner and no recent heartbeat',()=>{
 const f=fixture();
 const root=join(f.base,'.practice/session-lifecycle');
 const iron=f.attempt('DeadHaggis',ELSEWHERE);
 iron.record('connected');
 iron.record('ready','2951 3450 0');
 const now=Date.now();
 const later=now+SERVER_SESSION_DROP_MS+1000;
 const live=()=>true,dead=()=>false;

 // Still refused while owner is alive, before SERVER_SESSION_DROP_MS, when dropped=false, or when required=true.
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,null,live,later)).toBeNull();
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,null,dead,now+SERVER_SESSION_DROP_MS-1000)).toBeNull();
 expect(isReclaimableProtectedIronmanReason('ended stopped after logout timeout')).toBe(true);
 expect(isReclaimableProtectedIronmanReason('session active or outcome unknown')).toBe(true);
 expect(isReclaimableProtectedIronmanReason('ended stopped')).toBe(false);
 expect(()=>liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:false})).toThrow('not confirmed');
 expect(()=>liveLogoutRef('DeadHaggis',f.base,true,later,dead,{dropped:true})).toThrow('not confirmed');

 // Still refused while a recent live status heartbeat exists.
 f.status('DeadHaggis',{at:later-1000,result:''});
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,JSON.parse(JSON.stringify({server,at:later-1000})),dead,later)).toBeNull();
 expect(()=>liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:true})).toThrow('not confirmed');

 // Admitted once status is also stale past SERVER_SESSION_DROP_MS.
 f.status('DeadHaggis',{at:now,result:''});
 expect(liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:true})).toEqual({kind:'producer',attemptId:iron.attemptId});

 // Non-protected accounts remain refused even when dead and past SERVER_SESSION_DROP_MS.
 const other=f.attempt('Open');
 other.record('connected');
 other.record('ready','3000 3000 0');
 expect(deadProtectedIronmanSession('Open',server,root,null,dead,later)).toBeNull();
 expect(()=>liveLogoutRef('Open',f.base,false,later,dead,{dropped:true})).toThrow('not confirmed');
});

test('a dead owner of this PC lets the next login take its player over at once; the pid must be dead and the heartbeat its own',()=>{
 const f=fixture(),root=join(f.base,'.practice/session-lifecycle'),iron=f.attempt('DeadHaggis');
 iron.record('connected');
 iron.record('ready','2951 3450 0');
 const now=Date.now(),soon=now+1000,ref={kind:'producer' as const,attemptId:iron.attemptId};
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,null,dead,soon)).toEqual(ref);
 f.status('DeadHaggis',{at:now,result:'',sessionAttemptId:iron.attemptId});
 expect(liveLogoutRef('DeadHaggis',f.base,false,soon,dead,{dropped:true})).toEqual(ref);
 expect(()=>liveLogoutRef('DeadHaggis',f.base,false,soon,alive,{dropped:true})).toThrow('not confirmed');
 // A start that did not ask for it, and a repair, stay on the recovery path.
 for(const required of [true,false])expect(()=>liveLogoutRef('DeadHaggis',f.base,required,soon,dead,{dropped:required})).toThrow('not confirmed');
 // A fresh heartbeat of a login that this receipt does not name keeps the whole wait.
 for(const sessionAttemptId of [undefined,'9999999999999-1-1'])expect(deadProtectedIronmanSession('DeadHaggis',server,root,{server,at:now,sessionAttemptId},dead,soon)).toBeNull();
 // A receipt that names no machine keeps the whole wait.
 const old=f.attempt('FastHaggis',{machine:undefined});old.record('ready');
 expect(deadProtectedIronmanSession('FastHaggis',server,root,null,dead,Date.now()+SERVER_SESSION_DROP_MS-1000)).toBeNull();
 expect(deadProtectedIronmanSession('FastHaggis',server,root,null,dead,Date.now()+SERVER_SESSION_DROP_MS+1000)).toEqual({kind:'producer',attemptId:old.attemptId});
});

test('a start of this PC after the last sign of life ends its session, though another process holds the pid',()=>{
 const f=fixture(),root=join(f.base,'.practice/session-lifecycle'),iron=f.attempt('DeadHaggis');
 iron.record('ready','2951 3450 0');
 const seen=Date.now(),boot=seen+60_000,now=boot+25_000,ref={kind:'producer' as const,attemptId:iron.attemptId};
 const status=(at:number)=>({server,at,sessionAttemptId:iron.attemptId});
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,status(seen),alive,now,boot)).toEqual(ref);
 // A PC that started before the session, and a heartbeat after the start, name a process that can still run.
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,status(seen),alive,now,seen-60_000)).toBeNull();
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,status(boot+20_000),alive,now,boot)).toBeNull();
 // The start of this PC says nothing about a session of another machine.
 f.attempt('NotHaggis',ELSEWHERE).record('ready');
 expect(deadProtectedIronmanSession('NotHaggis',server,root,null,alive,now,boot)).toBeNull();
 expect(deadProtectedIronmanSession('NotHaggis',server,root,null,dead,now,boot)).toBeNull();
});

test('dead protected Iron Man logout timeout reclaims only when dead, stale, and dropped=true',()=>{
 const f=fixture();
 const iron=f.attempt('DeadHaggis',ELSEWHERE);
 iron.record('connected');
 iron.record('ready','2853 9636 0');
 iron.record('logout','timeout');
 iron.record('ended','stopped');
 iron.record('closed');
 const root=join(f.base,'.practice/session-lifecycle');
 const now=Date.now();
 const later=now+SERVER_SESSION_DROP_MS+1000;
 const dead=()=>false;
 f.status('DeadHaggis',{at:now,result:''});
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,null,()=>true,later)).toBeNull();
 expect(deadProtectedIronmanSession('DeadHaggis',server,root,null,dead,now+SERVER_SESSION_DROP_MS-1000)).toBeNull();
 expect(isReclaimableProtectedIronmanReason('ended stopped after logout timeout')).toBe(true);
 expect(isReclaimableProtectedIronmanReason('session active or outcome unknown')).toBe(true);
 expect(isReclaimableProtectedIronmanReason('ended stopped')).toBe(false);
 expect(()=>liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:false})).toThrow('not confirmed');
 expect(()=>liveLogoutRef('DeadHaggis',f.base,true,later,dead,{dropped:true})).toThrow('not confirmed');
 expect(liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:true})).toEqual({kind:'producer',attemptId:iron.attemptId});
});

test('power-cut null status files are treated as null past SERVER_SESSION_DROP_MS, or at once when they are older than the start of this PC',()=>{
 const f=fixture();
 const iron=f.attempt('DeadHaggis');
 iron.record('connected');
 iron.record('ready','3012 3206 0');
 const now=Date.now();
 const later=now+SERVER_SESSION_DROP_MS+1000;
 const statusFile=join(f.base,'.practice/status','DeadHaggis.json');
 writeFileSync(statusFile,Buffer.alloc(128));
 // Fresh NUL residue stays unreadable and blocks admission until the server drop window elapses.
 expect(()=>readAdmissionStatus('DeadHaggis',f.base,now+SERVER_SESSION_DROP_MS-1000)).toThrow();
 expect(()=>liveLogoutRef('DeadHaggis',f.base,false,now+SERVER_SESSION_DROP_MS-1000,dead,{dropped:true})).toThrow();
 // The power cut ended the writer of a file from before the start of this PC.
 const cut=(bootedAt()-2*PID_START_SLACK_MS)/1000;
 utimesSync(statusFile,cut,cut);
 expect(readAdmissionStatus('DeadHaggis',f.base,cut*1000+1000)).toBeNull();
 expect(liveLogoutRef('DeadHaggis',f.base,false,Date.now(),dead,{dropped:true})).toEqual({kind:'producer',attemptId:iron.attemptId});
 utimesSync(statusFile,now/1000,now/1000);
 // Past SERVER_SESSION_DROP_MS, NUL residue is treated as null so the dead protected session can be reclaimed.
 expect(readAdmissionStatus('DeadHaggis',f.base,later)).toBeNull();
 expect(liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:true})).toEqual({kind:'producer',attemptId:iron.attemptId});
 // Non-NUL corrupt JSON stays unreadable even past SERVER_SESSION_DROP_MS.
 writeFileSync(statusFile,'{broken');
 expect(()=>readAdmissionStatus('DeadHaggis',f.base,later)).toThrow();
 expect(()=>liveLogoutRef('DeadHaggis',f.base,false,later,dead,{dropped:true})).toThrow();
});
