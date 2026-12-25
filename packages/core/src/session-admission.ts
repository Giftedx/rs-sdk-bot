import { LIVE_SERVER, isLiveWorld } from './websocket-proxy';
import {existsSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {serverFromEnv} from './bot-env-server';
import {liveStatusDir,resolveBotEnvPath,statusReadDirs} from './practice-paths';
import {ownerMachine,readAttemptReceiptById,readLogoutProof,resolveLifecycleRoot,scanAttemptsNewestFirst,verifyLegacyLogout,type LegacyLogoutClaim} from './session-lifecycle';
import {isProtectedIronmanName} from './ironman-accounts';
import {beforeBoot,bootedAt} from './proc';
import {assertNoRecoveryLease} from './session-recovery-permit';
import {pidAlive} from './session-takeover';
import {crashResidue} from './worker-release';
export type ProducerProofRef={kind:'producer';attemptId:string};

export { missionSignature, successfulEnd } from './session-mission';

export type BootstrapLogoutRef={kind:'bootstrap';account:string;statusAt:number};
export type LiveLogoutRef=ProducerProofRef|LegacyLogoutClaim|BootstrapLogoutRef;
// First start for an account with no producer attempts. verifyLegacyLogout refuses every legacy claim, so without
// this path an account that predates the session producer can never start. A live session rewrites its status every
// few seconds and the server drops a disconnected session after 500 ticks (200 s), so a status unchanged for 15 min
// means no session is open; a second login would also be refused by the server. The first producer session then
// writes the logout receipt that every later start uses. Repairs (required) still need producer proof.
export const BOOTSTRAP_STATUS_AGE_MS=15*60*1000;
// No log reconstruction: the producer owns every new connection attempt. Historical sessions need an
// explicitly sealed legacy claim; a missing status or a RESULT string never proves their logout.
// A repair (required) keeps the authenticated recovery path: it needs producer proof.
/** The server name that keys `account`'s live session receipts: the SERVER of its bot.env when that names the live
 * world, else LIVE_SERVER. The session lifecycle keys each receipt by the server of the login, and live HaggisIron logs
 * in to rs-sdk.maxbittker.com, so a read under LIVE_SERVER finds none of its proofs. */
export function liveAccountServer(account:string,base:string):string{
 let env:string;
 try{env=readFileSync(resolveBotEnvPath(account,base),'utf8');}catch{return LIVE_SERVER;}
 const server=serverFromEnv(env);
 return isLiveWorld(server)?server:LIVE_SERVER;
}
function assertStatusCovered(status:any,account:string,attemptId:string,createdAt:number,loggedOutAt:number){
 if(!isLiveWorld(status?.server))return;
 if(Number.isFinite(status.at)&&status.at>loggedOutAt&&!Number.isFinite(status.started)&&!status.sessionAttemptId)throw Error('latest status is not covered by the producer logout: '+account);
 if((Number.isFinite(status.started)&&status.started>loggedOutAt)
  ||(status.sessionAttemptId&&status.sessionAttemptId!==attemptId&&(!Number.isFinite(status.started)||status.started>=createdAt)))throw Error('latest status is not covered by the producer logout: '+account);
}

// The server drops a disconnected session after 500 ticks.
export const SERVER_SESSION_DROP_MS=200_000;
// The connect-failed details (inprocess.ts connectFailedDetail) of an attempt that ended before its game socket opened:
// ClientStream.openSocket rejects with the WebSocket, and cache.ts throws on an error status of a cache request. A
// second try inside one attempt follows only the server's reply 6, which refuses the client. A login reply
// ("Account already logged in" names an open session), a timeout and a missing packet observer come after the login
// block was sent and prove nothing about the session, so those attempts stay held (session-lifecycle.ts attemptOutcome).
const NO_GAME_SOCKET=/^(?:\[object WebSocket\]|Error: lite: GET \S+ failed with \d+)/;
// A network error of a bootstrap request (session.ts startSession fetches /api/version, /crc, the archives and the loc
// index only before GameConnection.connect, or after the server's reply 6). connectFailedDetail writes the first
// sentence of the thrown error, then the observed requests; the request that threw is the last row, with that sentence.
function bootstrapFetchFailed(detail:string):boolean{
 const at=detail.indexOf(' http=');
 if(at<=0)return false;
 let rows:unknown;
 try{rows=JSON.parse(detail.slice(at+6));}catch{return false;}
 if(!Array.isArray(rows)||!rows.length)return false;
 const last=rows[rows.length-1] as {url?:unknown;error?:unknown;status?:unknown}|null;
 return typeof last?.url==='string'&&last.status===undefined&&last.error===detail.slice(0,at);
}
type Receipt=NonNullable<ReturnType<typeof readAttemptReceiptById>>['receipt'];
function isDeadPreConnectFailure(receipt:Receipt,account:string,server:string,alive:(pid:number)=>boolean,now:number):boolean{
 if(!receipt||receipt.account.toLowerCase()!==account.toLowerCase()||receipt.server!==server)return false;
 if(!Number.isFinite(receipt.owner?.pid)||receipt.owner.pid<=0||alive(receipt.owner.pid))return false;
 if(!receipt.events.every(e=>e.kind==='connecting'||e.kind==='connect-failed'||e.kind==='closed'))return false;
 const failed=receipt.events.filter(e=>e.kind==='connect-failed');
 const detail=failed[0]?.detail??'';
 return failed.length===1&&(NO_GAME_SOCKET.test(detail)||bootstrapFetchFailed(detail))&&now-receipt.updatedAt>=SERVER_SESSION_DROP_MS;
}

/** The session below the newest attempts of `account` when each of those opened no game socket, has a dead owner and is
 * older than the server's session drop: the account is as that session's end left it. Null when the newest attempt is
 * not such a failure, or the first other attempt has no `logged-out` or `disconnected` end. */
export type SessionBelowDeadPreConnects={attemptId:string;createdAt:number;end:'logged-out'|'disconnected';endedAt:number};
export function sessionBelowDeadPreConnects(account:string,server:string,lifecycle:{root?:string;base?:string},
 alive:(pid:number)=>boolean,now:number):SessionBelowDeadPreConnects|null{
 let skipped=0,result:SessionBelowDeadPreConnects|null=null;
 scanAttemptsNewestFirst(account,server,entry=>{
  const r=entry.receipt;
  if(!r)return false;
  if(isDeadPreConnectFailure(r,account,server,alive,now)){skipped++;return true;}
  if(skipped===0||r.account.toLowerCase()!==account.toLowerCase()||r.server!==server)return false;
  const end=r.events.find(e=>e.kind==='ended');
  if(end?.detail==='logged-out'||end?.detail==='disconnected')result={attemptId:r.attemptId,createdAt:r.createdAt,end:end.detail,endedAt:end.at};
  return false;
 },lifecycle);
 return result;
}

// Start admission only. The newest attempts opened no game socket, their owners are dead and the newest is older than
// the server's session drop, so the account is as offline as the confirmed logout before them left it. With `dropped`
// (the swarm start of a live Ironman job), an older session that the server dropped counts as that end too: the
// attempts after it changed nothing in the world, so the next login takes the dropped player over, as it would directly
// after the drop. The controller accepts only the latest attempt as a repair proof (swarm.ts currentLogout), so a
// repair never takes this path.
function priorConfirmedAfterDeadPreConnects(account:string,server:string,root:string,status:any,alive:(pid:number)=>boolean,now:number,dropped:boolean):ProducerProofRef|null{
 const below=sessionBelowDeadPreConnects(account,server,{root},alive,now);
 if(!below||(below.end!=='logged-out'&&!dropped))return null;
 assertStatusCovered(status,account,below.attemptId,below.createdAt,below.endedAt);
 return{kind:'producer',attemptId:below.attemptId};
}

/** True when a held logout-proof reason on a protected Iron Man account may be reclaimed from a dead owner PID after
 * deadSessionWaitMs (shared by liveLogoutRef and fleet-trade-claim). */
export const isReclaimableProtectedIronmanReason=(reason:string|undefined):boolean=>
 reason==='session active or outcome unknown'||reason==='ended stopped after logout timeout';

/** How long the session of a dead process must be silent before the next login. None when its receipt names this
 * machine: the dead pid proves that nothing plays the account. The server keeps the player of a lost client in the world
 * for 500 to 1000 ticks, all of them on the board clock, and the next login takes the player over (World.ts "Taking over
 * existing session"), which is not a relog (Playtime.ts). The pid of another machine proves nothing here, so that
 * session must be old enough for the server to have dropped it. */
export const deadSessionWaitMs=(owner:{machine?:string}):number=>owner.machine===ownerMachine()?0:SERVER_SESSION_DROP_MS;

/** Admits a protected Iron Man account whose last session crashed after ready or ended on a logout timeout with a
 * dead owner PID and no sign of life for deadSessionWaitMs. Protected Iron Man accounts are barred from standalone
 * session-recovery (NEVER_RECOVERED / validateRecoveryRequest), so their own live-runner must reclaim a dead session. */
export function deadProtectedIronmanSession(account:string,server:string,root:string,status:any,
 alive:(pid:number)=>boolean,now:number,boot=bootedAt()):ProducerProofRef|null{
 if(!isProtectedIronmanName(account))return null;
 const proof=readLogoutProof(account,server,{root});
 if(proof.state!=='held'||!isReclaimableProtectedIronmanReason(proof.reason))return null;
 const latest=readAttemptReceiptById(account,server,proof.attemptId,{root})?.receipt;
 if(!latest||!Number.isFinite(latest.owner?.pid)||latest.owner.pid<=0)return null;
 const beat=status&&isLiveWorld(status.server)&&Number.isFinite(status.at)?status.at:0,seen=Math.max(latest.updatedAt,beat);
 // A heartbeat that names no attempt, or a later one, is not of this session: the whole wait is due.
 const own=!beat||(typeof status.sessionAttemptId==='string'&&status.sessionAttemptId<=proof.attemptId);
 const wait=own?deadSessionWaitMs(latest.owner):SERVER_SESSION_DROP_MS;
 // After a start of this PC another process can hold the pid of the dead one.
 if(!(wait===0&&beforeBoot(seen,boot))&&alive(latest.owner.pid))return null;
 return now-seen>=wait?{kind:'producer',attemptId:proof.attemptId}:null;
}

/** `dropped`: admit a held proof of a session that the server dropped (session-lifecycle.ts `ended disconnected`). */
export type LiveAdmissionOptions={dropped?:boolean};
export const DROPPED_SESSION_REASON='ended disconnected';

function resolveAdmissionStatusPath(account:string,base:string):string{
 const statusDirs=statusReadDirs(base);
 return statusDirs.map(dir=>join(dir,account+'.json')).find(p=>existsSync(p))??join(liveStatusDir(base),account+'.json');
}

function readAdmissionStatusAt(statusPath:string,now:number):any{
 if(!existsSync(statusPath))return null;
 const raw=readFileSync(statusPath);
 if(crashResidue(raw,statSync(statusPath).mtimeMs,now))return null;
 return JSON.parse(raw.toString('utf8'));
}

export function readAdmissionStatus(account:string,base:string,now=Date.now()):any{
 return readAdmissionStatusAt(resolveAdmissionStatusPath(account,base),now);
}

export function liveLogoutRef(account:string,base:string,required=false,now=Date.now(),
 alive:(pid:number)=>boolean=pidAlive,options:LiveAdmissionOptions={}):LiveLogoutRef|null{
 assertNoRecoveryLease(account,base);
 const server=liveAccountServer(account,base);
 const root=resolveLifecycleRoot(account,server,base),proof=readLogoutProof(account,server,{root});
 const statusPath=resolveAdmissionStatusPath(account,base);
 const status=readAdmissionStatusAt(statusPath,now);
 if(proof.state==='confirmed'){
  const latest=readAttemptReceiptById(account,server,proof.attemptId,{root})?.receipt;
  if(!latest)throw Error('producer logout receipt changed: '+account);
  assertStatusCovered(status,account,proof.attemptId,latest.createdAt,proof.loggedOutAt);
  return{kind:'producer',attemptId:proof.attemptId};
 }
 if(proof.state==='held'){
  // Only the swarm start of a live Ironman job sets `dropped`. The server keeps a dropped player in the world, and the
  // next login takes the player over (World.ts "Taking over existing session"), which is not a relog (Playtime.ts).
  // A session that is still open, a failed connect and an unknown end stay held for the session recovery.
  if(options.dropped&&proof.reason===DROPPED_SESSION_REASON)return{kind:'producer',attemptId:proof.attemptId};
  if(!required&&options.dropped===true){
   const deadIron=deadProtectedIronmanSession(account,server,root,status,alive,now);
   if(deadIron)return deadIron;
  }
  const fallback=required?null:priorConfirmedAfterDeadPreConnects(account,server,root,status,alive,now,options.dropped===true);
  if(fallback)return fallback;
 }
 if(proof.state!=='none')throw Error('account logout is not confirmed: '+account+' '+proof.reason);
 const liveClaim=join(base,'.practice/live/session-proofs',account.toLowerCase()+'.json');
 const legacyClaim=join(base,'.practice/coordinator/session-proofs',account.toLowerCase()+'.json');
 const claimPath=existsSync(liveClaim)?liveClaim:legacyClaim;
 if(existsSync(claimPath)){
  const claim=JSON.parse(readFileSync(claimPath,'utf8'));
  if(claim.account?.toLowerCase()!==account.toLowerCase()||claim.server!==server||claim.statusPath!==statusPath)throw Error('legacy logout claim identity mismatch: '+account);
  const checked=verifyLegacyLogout(claim,{root});
  if(checked.state!=='legacy-confirmed')throw Error('legacy logout claim refused: '+account+' '+checked.reason);
  return claim;
 }
 if(!required&&isLiveWorld(status?.server)&&Number.isFinite(status.at)&&status.at>0&&now-status.at>=BOOTSTRAP_STATUS_AGE_MS)return{kind:'bootstrap',account,statusAt:status.at};
 if(required||isLiveWorld(status?.server))throw Error('account needs an explicit legacy logout claim: '+account);
 return null;
}

/** The refusal of one account's session admission. It is not an infrastructure fault: the swarm keeps it out of the
 * shared infra circuit (infra-circuit-breaker.ts), which would otherwise hold the starts of every other account. */
export class SessionAdmissionError extends Error {
 readonly account:string;
 constructor(account:string,cause:unknown){
  super(cause instanceof Error?cause.message:String(cause),{cause});
  this.account=account;
 }
}

// Re-read every selected participant in the same synchronous turn as the launch.
// This blocks stale controller admission and partial hosted/orchestrated connection attempts.
export function withSessionAdmission<T>(accounts:readonly string[],base:string,launch:()=>T,options:LiveAdmissionOptions={}):T {
 for(const account of accounts){
  try{liveLogoutRef(account,base,false,Date.now(),pidAlive,options);}
  catch(error){throw new SessionAdmissionError(account,error);}
 }
 return launch();
}
