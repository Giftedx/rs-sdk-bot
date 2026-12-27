// Readiness is read-only with --check. Default writes a non-authorizing report.
// Only --authorize can issue login permission after all evidence passes.
import { LIVE_BASE, LIVE_SERVER, LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import {haggisActivities,haggisTravel,loadSnapshot,scheduleOverall,overallLaunchTarget,overallInputs,REHEARSAL_ROUTE,TRICKS,type Activity,type ScheduleResult} from '../packages/planner/src/haggis';
import {idsFor} from '../packages/planner/src/supply-bill';
import {FLEET} from './fleet';
import {loadOwners} from '../packages/core/src/fleet';
import {launchContext,readBound,sha,fresh,validateSupplies,validateRehearsals,type Binding,type SupplyRequirement} from '../packages/core/src/launch-evidence';
import { FREE_FLOOR_GB } from '../packages/core/src/memory';
import {atomicJson} from '../packages/core/src/plan-lock';
import {liveFleetDataDir,resolveFleetDataDir} from '../packages/core/src/practice-paths';
import {RESERVED_ACCOUNTS} from '../packages/core/src/specialist-boards';
import { activePin } from '../packages/core/src/release-pin-load';

const RESERVED_SET=new Set(RESERVED_ACCOUNTS.map(n=>n.toLowerCase()));
const UNFERMENTED_WINE_ID=1995;
const VARROCK_TELEPORT_RUNES:[number,string,number][]=[[563,'law rune',1],[554,'fire rune',1],[556,'air rune',3]];

export function ownedFleetAccounts(root:string):string[]{
 const byLower=new Map<string,string>();
 const add=(name:string,server:string)=>{
  const key=name.toLowerCase();
  if(server.toLowerCase()===LIVE_SERVER&&!RESERVED_SET.has(key)&&!byLower.has(key))byLower.set(key,name);
 };
 for(const a of FLEET)if(a.role!=='main')add(a.name,a.server);
 for(const file of [join(liveFleetDataDir(root),'fleet','owners.json'),join(resolveFleetDataDir(root),'fleet','owners.json'),join(root,'fleet','owners.json')]){
  if(!existsSync(file))continue;
  for(const [name,owner] of loadOwners(file))add(name,owner.server);
 }
 return [...byLower.values()];
}

export function gateRequirements(rawRequirements:readonly SupplyRequirement[],catalog:readonly {id:number;name:string;debugname?:string}[]):SupplyRequirement[]{
 const out:SupplyRequirement[]=[];
 let maxWine=0;
 let wineItem='unfermented wine';
 for(const r of rawRequirements){
  const norm=r.item.trim().toLowerCase().replace(/\s*\(noted\)$/,'');
  if(r.itemId===undefined&&norm==='varrock teleport'){
   for(const [itemId,item,perCast] of VARROCK_TELEPORT_RUNES)out.push({item,itemId,count:r.count*perCast});
   continue;
  }
  let itemId=r.itemId;
  if(itemId===undefined){
   const ids=idsFor(r.item,catalog);
   if(ids.length===1)itemId=ids[0];
  }
  if(itemId===UNFERMENTED_WINE_ID||norm==='unfermented wine'){
   if(r.count>maxWine)maxWine=r.count;
   continue;
  }
  out.push({item:r.item,count:r.count,...(itemId===undefined?{}:{itemId})});
 }
 if(maxWine>0)out.push({item:wineItem,itemId:UNFERMENTED_WINE_ID,count:maxWine});
 return out;
}

// The main goal is Overall rank 1 under the record (AGENTS.md), not all 24 boards. Overall must win by a 2% margin,
// and every activity that starts before the Overall finish must have MEASURED inputs: one still running then sets
// the finish rate. Work that starts after Overall does not gate it.
export function overallWins(plan:ScheduleResult,activities:Activity[]):string{
 const o=plan.boards.find(b=>b.id==='overall');
 if(!o||o.deadline===null||typeof o.finish!=='number'||!Number.isFinite(o.finish)||o.finish<=0)throw Error('Overall board missing or never finishes');
 const margin=o.deadline-overallLaunchTarget(o.deadline);
 if(o.status!=='WIN'||(o.slack??-1)<margin)throw Error(`Overall needs a ${margin}-tick margin: finish ${o.finish}, deadline ${o.deadline}, slack ${o.slack}`);
 const byId=new Map(activities.map(a=>[a.id,a]));
 const activeIds=[...new Set(plan.order.filter(p=>p.start<o.finish!&&!((p.ticks??(p.end-p.start))<=0&&(p.landsAt??p.end)<=p.start)).map(p=>p.id))];
 const unmeasured=activeIds.filter(id=>{const a=byId.get(id);if(!a)return true;const {patches:_patches,...effective}=a;return /"evidence":"(ESTIMATE|CODE-READ)"/.test(JSON.stringify(effective));});
 if(unmeasured.length)throw Error(`${unmeasured.length} activities before Overall lack MEASURED inputs: ${unmeasured.slice(0,8).join(', ')}`);
 return `Overall wins by ${o.slack} ticks (margin ${margin}) with measured inputs`;
}

export function evaluateLaunch(root:string,snapshot:string,now=Date.now(),authorize=false){
 const bindings:Binding[]=[],gates:{name:string;pass:boolean;detail:string}[]=[];
 let context='',expected:Record<string,number>={},requirements:{item:string;count:number;itemId?:number}[]=[],expiresAt=now+600000;
 const read=(path:string)=>{const raw=readFileSync(join(root,path));bindings.push({path,sha256:sha(raw)});return JSON.parse(raw.toString())};
 const bound=(ref:Binding,json=true)=>readBound(root,ref,bindings,json);
 const check=(name:string,fn:()=>string)=>{try{gates.push({name,pass:true,detail:fn()})}catch(e){gates.push({name,pass:false,detail:String(e).slice(0,300)})}};
 check('plan wins',()=>{
  const c=launchContext(root,snapshot);context=c.context;bindings.push(...c.bindings);
  const opts={travel:haggisTravel(),mode:'realistic' as const,tricks:new Set(TRICKS),force:REHEARSAL_ROUTE};
  const activities=haggisActivities(),targets=loadSnapshot(join(root,snapshot)),plan=scheduleOverall(targets,activities,opts);
  read('packages/planner/src/haggis-boards.json');
  if(activePin()?.changed(file=>file==='packages/planner/src/haggis-boards.json').length)throw Error('The pinned Haggis plan differs from the launch table. Load the current release.');
  const inputs=overallInputs(activities,opts,plan);
  const detail=overallWins(plan,inputs.selected);
  for(const b of plan.boards)if(b.deadline!==null&&typeof b.finish==='number'&&Number.isFinite(b.finish)&&b.finish>0)expected[b.id]=b.finish;
  requirements=inputs.requirements.supplies;return detail;
 });
 check('rehearsed',()=>{
  const dir=join(root,'.practice/rehearsals');
  const runs=readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>read('.practice/rehearsals/'+f)).sort((a,b)=>b.at-a.at).slice(0,3);
  expiresAt=Math.min(expiresAt,validateRehearsals(runs,context,expected,now,bound));return 'Three distinct full-clock rehearsals match current context and raw logs';
 });
 check('supplies staged',()=>{
  const s=read('.practice/haggis-supplies.json'),catalog=read('knowledge/items.json');
  const suppliesExpiry=validateSupplies(s,context,gateRequirements(requirements,catalog),catalog,ownedFleetAccounts(root),now,bound);
  expiresAt=Math.min(expiresAt,suppliesExpiry);return 'Exact item reservations covered by owned delivery and bank receipts';
 });
 check('fresh targets',()=>{
  const s=read(snapshot),at=Date.parse(s.takenAt);
  if(!fresh(at,now,3600000)||s.base!==LIVE_BASE||s.tickMs!==LIVE_TICK_MS)throw Error('Target observation missing, stale, future-dated or wrong server/tick units');
  expiresAt=Math.min(expiresAt,at+3600000);return 'Target observation is under one hour old';
 });
 check('machine clear',()=>{
  // Monitor is volatile: do not hash it into the token. Limit token lifetime to this observation.
  const m=JSON.parse(readFileSync(join(root,'.practice/monitor.json'),'utf8'));
  if(!fresh(m.at,now,120000)||!Array.isArray(m.alerts)||m.alerts.some((a:any)=>a.level!=='fixed')||!Number.isFinite(m.freeGB)||m.freeGB<FREE_FLOOR_GB)throw Error(`Need recent monitor, no open alerts and ${FREE_FLOOR_GB} GiB free`);
  expiresAt=Math.min(expiresAt,m.at+120000);return 'Recent monitor, no alerts, memory floor met';
 });
 const ready=gates.every(g=>g.pass);
 return {version:2,go:authorize&&ready,ready,at:now,expiresAt,context,snapshot,bindings:[...new Map(bindings.map(b=>[b.path,b])).values()],gates};
}
if(import.meta.main){
 const root=resolve(import.meta.dir,'..'),arg=process.argv.slice(2).find(a=>!a.startsWith('--'));
 const snapshot=arg?relative(root,resolve(arg)).replaceAll('\\','/'):'research/hiscores-live.json';
 const report=evaluateLaunch(root,snapshot,Date.now(),process.argv.includes('--authorize'));
 if(!process.argv.includes('--check')){
  atomicJson(join(root,process.argv.includes('--authorize')?'.practice/haggis-go.json':'.practice/haggis-readiness.json'),report);
 }
 for(const g of report.gates)console.log(`${g.pass?'PASS':'FAIL'}  ${g.name}: ${g.detail}`);
 console.log(report.go?'GO: evidence-bound main login authorized':report.ready?'READY: not authorized; explicit --authorize required':'NO-GO: main remains offline');
 process.exitCode=report.ready?0:1;
}
