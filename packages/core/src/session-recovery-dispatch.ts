import { LIVE_SERVER } from './websocket-proxy';
import {appendFileSync,existsSync,readFileSync,renameSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,dirname} from 'node:path';
import {launchPermittedRecovery,recoveryPermitPaths,validateRecoveryRequest,assertNativeFixtureRoot,assertRecoveryNotStopped,FLEET_REFUSALS,type ControlledRecoveryRequest} from './session-recovery-permit';
import {cachedLaunchRevision} from './worker-release';

type ActiveRecovery={account:string;started:number;pid:number};
type Launch={child:{pid:number};completion:Promise<unknown>};
type DispatchOptions={base:string;server:string;nativeFixture?:boolean;maxConcurrent?:number;admit?:(request:ControlledRecoveryRequest)=>void;
 launch?:(request:ControlledRecoveryRequest)=>Launch;now?:()=>number;log?:(line:string)=>void};
// Fixed local causes only: arbitrary exceptions can contain credentials or environment values.
const setupCauses=new Set([
 'recovery waits for runtime source owner','recovery owner stopped','recovery admission unavailable',
 'recovery account still active',...['invalid','maxBots','memory'].map(x=>'recovery admission waiting: '+x),
 'no worker progress: release pin missing; live starts paused','no worker progress: release source changed; live starts paused',
 'no worker progress: linked release source unsupported','native fixture boundary invalid',
 'recovery controller owner changed','recovery source changed','recovery task authorization missing',
 'recovery task owner changed','recovery request lease changed','recovery exact failure changed',
 'recovery assignment is active or reserved','recovery completed assignment is not ordinary retired work',
 'recovery completed account has an open hold','recovery completed mission unavailable','recovery completed work needs a different mission',
 'recovery account has an active external observation','recovery lifecycle ownership malformed','recovery orphan owner unknown',
 'recovery previous session owner still alive','recovery completed account already has producer history',
 'recovery completed end or mission changed','recovery completed producer ownership changed','recovery permit expired or changed',
 'recovery qualification missing','recovery qualification outside delivery','recovery qualification changed',
 'recovery lacks current controller-native qualification','recovery native output outside delivery',
 'recovery native proof is not linked to its gate','recovery native proof gate binding changed',
 'recovery remote launch outside the repository controller; no lease issued','recovery runner differs from permit',
 'invalid recovery child','recovery child deadline; lease held','recovery child consumption not bound',
 'recovery child did not confirm preserved cleanup','recovery producer result superseded or crossed',
 ...FLEET_REFUSALS.map(x=>'recovery fleet ownership unresolved: '+x),
]);
function setupCause(error:unknown){
 const message=error instanceof Error?error.message:'',code=(error as NodeJS.ErrnoException|null)?.code;
 return setupCauses.has(message)?message:['ENOENT','EACCES','EPERM','EEXIST','ENOSPC'].includes(code??'')?'filesystem '+code:'unclassified setup error';
}
// The existing swarm's asynchronous repair branch. Native proof invokes this SAME handler with an isolated
// local state tree; it does not start a second production controller or copy the dispatch logic.
export function createRecoveryDispatch(options:DispatchOptions){
 const {base,server}=options,now=options.now??Date.now;
 const log=(line:string)=>{try{(options.log??console.log)(line);}catch{/* logging cannot release ownership or retry a child */}};
 if(options.nativeFixture)assertNativeFixtureRoot(base,server);else if(server!==LIVE_SERVER)throw Error('recovery dispatch fixture/server boundary invalid');
 const file=join(base,'.practice/swarm-repair.json'),defaultClaimed=file+'.processing';
 const maxConcurrent=Math.max(1,options.maxConcurrent??1);
 const activeMap=new Map<string,ActiveRecovery>();
 const pendingReceipts=new Map<string,{raw:string;result:unknown;archive?:string;logged:boolean}>();
 const seen=new Set<string>();
 const owns=(claimedPath:string,raw:string)=>existsSync(claimedPath)&&readFileSync(claimedPath,'utf8')===raw;
 const receipt=(raw:string,result:unknown)=>appendFileSync(file+'.results.jsonl',JSON.stringify({at:now(),raw,result})+'\n');
 const remove=(claimedPath:string,raw:string)=>{if(owns(claimedPath,raw))rmSync(claimedPath);};
 const flush=(claimedPath:string)=>{
  const pending=pendingReceipts.get(claimedPath);if(!pending)return;
  if(!pending.logged){receipt(pending.raw,pending.result);pending.logged=true;}
  if(pending.archive){if(owns(claimedPath,pending.raw))renameSync(claimedPath,pending.archive);}else remove(claimedPath,pending.raw);
  pendingReceipts.delete(claimedPath);
 };
 const emit=(claimedPath:string,raw:string,result:unknown,archive?:string)=>{pendingReceipts.set(claimedPath,{raw,result,archive,logged:false});flush(claimedPath);};
 const launch=options.launch??((r:ControlledRecoveryRequest)=>launchPermittedRecovery(r,base,options.nativeFixture?{nativeFixture:true,source:()=>cachedLaunchRevision()}:{}));
 return{
  get active():Readonly<ActiveRecovery>|undefined{const first=activeMap.values().next().value;return first?{...first}:undefined;},
  get activeList():readonly Readonly<ActiveRecovery>[]{return [...activeMap.values()].map(a=>({...a}));},
  handle(raw:string,admit=options.admit,claimedPath=defaultClaimed):boolean{
   const wasPending=pendingReceipts.get(claimedPath)?.raw===raw;if(pendingReceipts.has(claimedPath)){flush(claimedPath);if(wasPending)return true;}
   let request:any;try{request=JSON.parse(raw);}catch{return false;}
   if(request?.kind!=='session-recovery')return false;
   if(!owns(claimedPath,raw))throw Error('recovery processing ownership changed');
   const acctKey=typeof request.account==='string'?request.account.toLowerCase():'';
   if(activeMap.size>=maxConcurrent||(acctKey&&activeMap.has(acctKey)))return true;
   if(seen.has(raw)){emit(claimedPath,raw,{changed:false,sessionRecovered:false,reason:'recovery request already handled; no retry'});return true;}
   if(options.nativeFixture)assertNativeFixtureRoot(base,server);
   // Claim the exact bytes before any admission decision. An ambiguous crash or lost result
   // then needs an explicit replacement request, including when no account permit was issued.
   const digest=createHash('sha256').update(raw).digest('hex'),handled=join(base,'.practice/live/session-recovery/dispatch',digest+'.json');
   mkdirSync(dirname(handled),{recursive:true});
   try{writeFileSync(handled,JSON.stringify({schema:'session-recovery-dispatch/1',at:now(),pid:process.pid,requestSha256:digest}),{flag:'wx'});seen.add(raw);}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;seen.add(raw);emit(claimedPath,raw,{changed:false,sessionRecovered:false,reason:'recovery request already handled or interrupted; inspect retained account lease and child output; no retry'});return true;}
   try{validateRecoveryRequest(request);if(request.server!==server)throw Error('recovery dispatch server mismatch');}
   catch{seen.add(raw);emit(claimedPath,raw,{changed:false,sessionRecovered:false,reason:'invalid controlled recovery request; no lease issued'});return true;}
   // The real launcher independently verifies the qualification files; the dispatch schema above
   // establishes the base identity and kind without treating caller JSON as native evidence.
   const controlled=request as ControlledRecoveryRequest;
   const paths=recoveryPermitPaths(request,base);
   if(existsSync(paths.lease)){
    seen.add(raw);
    emit(claimedPath,raw,{changed:false,sessionRecovered:false,reason:'existing recovery lease held; inspect original child; no retry'},join(dirname(paths.lease),'processing-held-'+request.nonce+'-'+now()+'.json'));
    log('SWARM recovery held: existing account lease; request preserved; no retry');return true;
   }
   let phase='source-owner';
   try{
    if(existsSync(join(base,'.practice/live/build-lock.json')))throw Error('recovery waits for runtime source owner');
    phase='stop';
    assertRecoveryNotStopped(request.account,base);
    phase='admission';
    if(!admit)throw Error('recovery admission unavailable');admit(controlled);
    phase='launch';
    const started=now(),launched=launch(controlled);seen.add(raw);
    const key=request.account.toLowerCase();
    activeMap.set(key,{account:request.account,started,pid:launched.child.pid});
    const finished=(result:unknown)=>{
     try{emit(claimedPath,raw,result);}
     catch{log('SWARM recovery result persistence failed; retained for review');}
     finally{activeMap.delete(key);}
    };
    void launched.completion.then(completed=>finished({changed:false,sessionRecovered:true,completed,reason:'confirmed session cleanup; old failure retained'}),
     error=>{const cause=setupCause(error);const leaseReleased=existsSync(paths.permit)&&!existsSync(paths.lease);log('SWARM recovery child held: '+cause);
      finished({changed:false,sessionRecovered:false,reason:'recovery child held; inspect fixed child output and retained account lease; no retry',child:{cause,...(leaseReleased?{leaseReleased:true}:{})}});});
   }catch(error){
    seen.add(raw);
    const leased=existsSync(paths.lease);
    emit(claimedPath,raw,{changed:false,sessionRecovered:false,reason:leased?'recovery setup failed after issuance; account lease held; no retry':'recovery setup refused; no lease issued; no retry',setup:{phase,cause:setupCause(error)}});
   }
   return true;
  },
 };
}
