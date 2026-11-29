import {writeFileSync,copyFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {type startStack,type StackOptions} from '../stack';
import {canBind} from '../ports';
import {rsSdkRoot} from '../paths';
import {runBotName} from '../prove';
import {createIsolatedProofStack,proofAccountEnv,proofEndpointsFor,selectProofEndpoints,type IsolatedProofStack,type ProofEndpoints} from '../order-proof-shared';
import {killTree} from '../../../core/src/proc';
import {readPracticeSave} from '../fleet-player-save';
import {questSweepExpectedExit,type CaseRecord,type Save} from './fixtures';

const root=resolve(import.meta.dir,'../../../..');

export function questSweepProofEndpoints(ports:{engine:number;gateway:number;management:number;tcp:number},instance:string){
 return proofEndpointsFor('quest-sweep',ports,instance);
}
export type {ProofEndpoints};
export function selectQuestSweepProofEndpoints(bind:typeof canBind=canBind,random:()=>number=Math.random){
 return selectProofEndpoints('quest-sweep',bind,random);
}
export function selectFreshQuestSweepProofName(caseIndex:number,occupied:(name:string)=>boolean=name=>existsSync(join(rsSdkRoot(),'bots',name)),
 candidate:(attempt:number)=>string=()=>runBotName('qsw',caseIndex),maxCandidates=8){
 for(let attempt=0;attempt<maxCandidates;attempt++){
  const name=candidate(attempt);
  if(!occupied(name))return name;
 }
 throw Error(`fresh quest-sweep practice account unavailable after ${maxCandidates} candidates`);
}
export function questSweepProofAccountEnv(text:string,p:ProofEndpoints){
 return proofAccountEnv(text,p,{allowBareLocalhost:true});
}
export async function startQuestSweepProofStack(p:ProofEndpoints,start?:(opts:StackOptions)=>ReturnType<typeof startStack>,tickMs=150):Promise<IsolatedProofStack>{
 return createIsolatedProofStack('quest-sweep',{endpoints:p,tickMs,start});
}
export function questSweepChildConfiguration(name:string,quest:string,p:ProofEndpoints,inherited:NodeJS.ProcessEnv=process.env){
 return{cmd:['bun','scripts/aio-quester.ts',name,'sweep',quest],cwd:root,windowsHide:true,
  env:{...inherited,...p.env,GATEWAY_URL:p.gateway,QUEST_SWEEP_OBSERVE_BANK:'',RANDOM_EVENTS:'0',LOOT_WATCH:'0'} as Record<string,string|undefined>};
}

type ProofChild={pid:number;stdout:ReadableStream<Uint8Array>;stderr:ReadableStream<Uint8Array>;exited:Promise<number>};
const delay=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
function collect(stream:ReadableStream<Uint8Array>){
 const reader=stream.getReader(),decoder=new TextDecoder(),parts:string[]=[];
 const done=(async()=>{try{for(;;){const {value,done}=await reader.read();if(done)break;parts.push(decoder.decode(value,{stream:true}));}}catch{}})();
 return{done,text:()=>parts.join(''),cancel:()=>{reader.cancel().catch(()=>{});}};
}
// One case child: bounded exit and pipe drain, then the log, the saved match, the after snapshot and the retained record.
// A child that times out or ends with an unexpected exit rejects here, so the caller's turn cleanup runs before any later case.
export async function runQuestSweepProofCase(o:{dir:string;record:CaseRecord;save:string;timeoutMs:number;spawn:()=>ProofChild;
 matched:()=>Promise<boolean>;retain:()=>void;kill?:(pid:number)=>Promise<void>;drainMs?:number}){
 const {record}=o,t=Date.now(),drainMs=o.drainMs??10000,kill=o.kill??killTree;
 let out:ReturnType<typeof collect>|undefined,err:ReturnType<typeof collect>|undefined,failure='';
 try{
  const p=o.spawn();out=collect(p.stdout);err=collect(p.stderr);
  let timer:ReturnType<typeof setTimeout>|undefined;
  const expired=new Promise<number>(resolve=>{timer=setTimeout(async()=>{
   record.timedOut=true;await kill(p.pid).catch(()=>{});
   resolve(await Promise.race([p.exited,delay(drainMs).then(()=>-1)]));
  },o.timeoutMs);});
  try{record.exit=await Promise.race([p.exited,expired]);}finally{clearTimeout(timer);}
  await Promise.race([Promise.all([out.done,err.done]),delay(drainMs)]);
 }catch(error){failure=String(error);}
 finally{
  out?.cancel();err?.cancel();
  writeFileSync(join(o.dir,record.id+'.log'),(out?.text()??'')+'\n--stderr--\n'+(err?.text()??'')+(failure?'\n--proof--\n'+failure:''));
  try{record.saveMatched=await o.matched();}catch(error){failure||=String(error);}
  try{
   copyFileSync(o.save,join(o.dir,record.id+'-after.sav'));
   if(record.id==='elena-heckel-dust'){
    const observed=(s:Save)=>({position:s.position,magic:s.skills[6],pack:s.inventories[93],bank:s.inventories[95]});
    console.log('QUEST_SWEEP_ELENA_OBSERVED '+JSON.stringify({before:observed(readPracticeSave(join(o.dir,record.id+'-before.sav'))),after:observed(readPracticeSave(o.save))}));
   }
  }catch(error){failure||=String(error);}
  record.seconds=Math.round((Date.now()-t)/1000);o.retain();
 }
 const expected=questSweepExpectedExit(record.id);
 if(failure||record.timedOut||record.exit!==expected)
  throw Error(`quest-sweep proof case ${record.id} failed: exit=${record.exit} expected=${expected} timedOut=${record.timedOut} saveMatched=${record.saveMatched}${failure?' '+failure:''}; later cases skipped`);
 return record;
}
