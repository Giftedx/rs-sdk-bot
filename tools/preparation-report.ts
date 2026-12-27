// Report: reconciles owned fleet gear and supplies against worker inputs and active jobs.
// Usage: bun tools/preparation-report.ts [hiscores.json] [out.json] [route-request.json]
import { LIVE_SERVER } from '../packages/core/src/websocket-proxy';
import {existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {haggisActivities,haggisTravel,loadSnapshot,overallRequirementsFor,publicTarget,REHEARSAL_ROUTE,scheduleOverall,TRICKS} from '../packages/planner/src/haggis';
import {stagingRequirements} from '../packages/planner/src/supply-bill';
import {supplyRoute,routeGateRequirements,type SupplyRouteRequest} from '../packages/planner/src/supply-route';
import type {TravelModel} from '../packages/planner/src/travel';
import {FLEET} from '../scripts/fleet';
import {goalReadiness} from './goal-readiness';
import {ownedLoadout,type GearSlot,type GearCount} from '../packages/planner/src/owned-loadout';
import {fireKit,meleeWeaponSlot} from '../packages/planner/src/gear-progression';
import {orderAccounting,validateRequest,type ItemOrder} from '../packages/workers/src/market';
import {observedRouteResources,type RouteActor} from './preparation-route-state';
import {FLEET_DIR,loadOwners,mySide,sideOf} from '../packages/core/src/fleet';
import {fleetStatusRows,type SnapshotFile} from '../packages/core/src/fleet-snapshots';
import {statusReadDirs} from '../packages/core/src/practice-paths';
import {brainPlannedJobs} from '../packages/fleet/src/fleet-sync';

type Requirement={item:string;count:number;itemId?:number;consumers?:string[]};
type Holder={name:string;count:number;at:number;state:'recent'|'stale'};
// Verified names in knowledge/items.json: Feather (314), Headless arrow (53).
// Do not guess singular forms for other supplies or expand composite gear requirements.
const aliases:Record<string,string>={'feathers':'feather','headless arrows':'headless arrow'};
const key=(s:string)=>{const name=s.trim().replace(/\s*\(noted\)$/i,'').toLowerCase();return aliases[name]??name;};
const integer=(n:unknown)=>Number.isSafeInteger(n)&&Number(n)>=0;

type GearJob={account?:string;accounts?:string[];script:string;args?:readonly string[];goal?:string;role?:string;env?:Record<string,string>};
const isGeBuyJob=(j:GearJob)=>j.script==='scripts/aio-market.ts'&&j.args?.[0]==='ge-buy';
type GearReservation=GearCount&{account:string};
function gearJobAccounts(job:GearJob):string[]{
 const names=job.accounts??(job.account?[job.account]:[]);
 if(!names.length||names.some(n=>typeof n!=='string'||!n)||job.accounts&&job.account)throw Error('Gear assignment needs exactly one account or accounts list');
 return names;
}

type PreparationSource={path:string;sha256:string|null};
type ObservationSource=PreparationSource&{kind:'status'|'snapshot';side:string;ownerSide:string};
// Preparation uses the same account observations as the fleet planners. Input hashes bind the actual registry,
// merged job files and selected observations; a fresh container needs no local status to retain shared stock.
export function readPreparationInputs(options:{base?:string;fleetDir?:string;side?:string;planFile?:string;fallbackAccounts?:readonly {name:string;server:string;role:string}[]}={}){
 const base=options.base??resolve(import.meta.dir,'..'),fleetDir=options.fleetDir??FLEET_DIR(),side=options.side??mySide(),server=LIVE_SERVER;
 const inputSources:Record<string,PreparationSource>={},issues:string[]=[],sources:Record<string,string>={},observationSources:Record<string,ObservationSource>={};
 const hash=(raw:string|Uint8Array)=>createHash('sha256').update(raw).digest('hex');
 const read=(path:string,key=path):string|null=>{
  try{const raw=readFileSync(path);inputSources[key]={path,sha256:hash(raw)};return raw.toString('utf8');}
  catch{inputSources[key]={path,sha256:null};return null;}
 };
 const defaultPlan=join(base,'swarm.json'),ownerPlan=resolve(base,options.planFile??process.env.SWARM_PLAN??defaultPlan);
 const planRaw=read(ownerPlan,'ownerPlan');
 if(planRaw===null)readFileSync(ownerPlan,'utf8');
 const rawPlan=JSON.parse(planRaw!);
 const merged={...rawPlan,jobs:[...(Array.isArray(rawPlan?.jobs)?rawPlan.jobs:[]),...brainPlannedJobs(base,Array.isArray(rawPlan?.jobs)?rawPlan.jobs:[])]};
 if(!Array.isArray(rawPlan?.jobs))throw Error('Preparation needs a readable jobs array');
 const afterPlan=existsSync(ownerPlan)?hash(readFileSync(ownerPlan)):null;
 if(afterPlan!==inputSources.ownerPlan!.sha256)throw Error('Preparation plan changed while reading: '+ownerPlan);
 const registry=join(fleetDir,'owners.json'),ownerRaw=read(registry,'owners'),owners=loadOwners(registry);
 if((existsSync(registry)?hash(readFileSync(registry)):null)!==inputSources.owners!.sha256)throw Error('Preparation owner registry changed while reading');
 const registered=ownerRaw?Object.keys(JSON.parse(ownerRaw).accounts??{}):[];
 const fallback=options.fallbackAccounts??FLEET;
 const protectedNames=new Set(['haggis',...fallback.filter(a=>a.role==='main').map(a=>a.name.toLowerCase()),
  ...merged.jobs.filter((j:GearJob)=>j.role==='main').flatMap(gearJobAccounts).map((n:string)=>n.toLowerCase())]);
 const named=new Map<string,string>();
 for(const name of [...registered,...fallback.filter(a=>a.role!=='main'&&a.server===server).map(a=>a.name),
  ...merged.jobs.filter((j:GearJob)=>j.role!=='main').flatMap(gearJobAccounts)]){
  if(typeof name!=='string'||!/^[a-z0-9]{1,12}$/i.test(name)||protectedNames.has(name.toLowerCase()))continue;
  const owner=owners.get(name.toLowerCase());
  if(owner&&owner.server!==server)continue;
  if(!named.has(name.toLowerCase()))named.set(name.toLowerCase(),name);
 }
 const jobs:GearJob[]=merged.jobs.filter((j:GearJob)=>j.role!=='main'&&gearJobAccounts(j).every(name=>{
  const owner=owners.get(name.toLowerCase());return !protectedNames.has(name.toLowerCase())&&sideOf(name,owners)===side&&(!owner||owner.server===server);
 }));
 const candidates:{row:any;side:string;source:PreparationSource&{kind:'status'|'snapshot'}}[]=[],local:any[]=[],files:SnapshotFile[]=[];
 for(const statusDir of statusReadDirs(base)){
  for(const file of existsSync(statusDir)?readdirSync(statusDir).filter(f=>f.endsWith('.json')):[]){
   const path=join(statusDir,file),raw=read(path);
   try{
    const row=raw===null?null:JSON.parse(raw);
    if(typeof row?.name!=='string'||row.name.toLowerCase()!==file.slice(0,-5).toLowerCase()){issues.push(file+': local status identity mismatch');continue;}
    local.push(row);candidates.push({row,side,source:{...inputSources[path]!,kind:'status'}});
   }catch{issues.push(file+': unreadable local status');}
  }
 }
 const snapshotDir=join(fleetDir,'snapshots');
 for(const file of existsSync(snapshotDir)?readdirSync(snapshotDir).filter(f=>f.endsWith('.json')):[]){
  const path=join(snapshotDir,file),raw=read(path);
  try{
   const snapshot=raw===null?null:JSON.parse(raw);
   if(typeof snapshot?.side!=='string'||!Array.isArray(snapshot.accounts)){issues.push(file+': invalid fleet snapshot');continue;}
   files.push(snapshot);
   for(const row of snapshot.accounts)candidates.push({row,side:snapshot.side,source:{...inputSources[path]!,kind:'snapshot'}});
  }catch{issues.push(file+': unreadable fleet snapshot');}
 }
 const candidateIndex=new Map<string,{row:any;side:string;source:PreparationSource&{kind:'status'|'snapshot'}}>();
 for(const c of candidates){
  if(typeof c.row?.name!=='string'||typeof c.row.server!=='string'||c.row.server.toLowerCase()!==server||c.row.practice)continue;
  const ck=`${c.side}|${c.row.name.toLowerCase()}|${c.row.at}`;
  if(!candidateIndex.has(ck))candidateIndex.set(ck,c);
 }
 const selected=fleetStatusRows(local,files,name=>owners.get(name.toLowerCase())?.side,side,server)
  .filter(row=>named.has(row.name.toLowerCase()));
 const statuses=selected.map(row=>{
  const key=row.name.toLowerCase(),source=candidateIndex.get(`${row.side}|${key}|${row.at}`);
  if(!source)throw Error('Preparation observation source missing: '+row.name);
  sources[row.name]=source.source.sha256!;
  observationSources[row.name]={...source.source,side:source.side,ownerSide:owners.get(key)?.side??source.side};
  // Legacy fleet packs normalized notes to base IDs. Only local status or the raw-ID snapshot schema can
  // establish carried items; a known empty legacy pack is still empty. Bank observations retain their own meaning.
  const rawInventory=source.source.kind==='status'||row.inventoryIds==='raw'||Array.isArray(row.inventory)&&row.inventory.length===0;
  named.set(key,row.name);return{...row,server,inventory:rawInventory?row.inventory:null};
 });
 const observed=new Set(statuses.map(row=>row.name.toLowerCase()));
 for(const[key,name]of named)if(!observed.has(key))issues.push(name+': missing live observation');
 const plan:{jobs:GearJob[];[key:string]:unknown}={...merged,jobs};
 return{plan,names:[...named.values()],statuses,issues,sources,observationSources,inputSources};
}
// These are the installed workers' input contracts, not release/route gates.
// Ranged and cow equipment remain exact. Fire keeps its existing alternatives.
export function preparationGear(jobs:GearJob[],statuses:any[],ownedNames:string[],now=Date.now(),reservations:GearReservation[]=[],orderJournals:Record<string,ItemOrder>={}){
 const assignments=jobs.flatMap(j=>gearJobAccounts(j).map(account=>({...j,account})));
 const owned=new Set(ownedNames.map(x=>x.toLowerCase()));
 const displayNameByLower=new Map<string,string>();
 for(const n of ownedNames){const l=n.toLowerCase();if(!displayNameByLower.has(l))displayNameByLower.set(l,n);}
 const fresh=(at:unknown)=>typeof at==='number'&&at>0&&at<=now&&now-at<=300000;
 const latestLiveByName=new Map<string,any>();
 for(const s of statuses){
  if(typeof s?.name!=='string'||s.server!==LIVE_SERVER||s.practice)continue;
  const l=s.name.toLowerCase(),prior=latestLiveByName.get(l);
  if(!prior||(s.at??0)>(prior.at??0))latestLiveByName.set(l,s);
 }
 const validItems=(items:any)=>Array.isArray(items)&&items.every(i=>integer(i?.id)&&integer(i?.count)&&i.count>0&&(i.baseId===undefined||integer(i.baseId)));
 const holdersByItemId=new Map<number,string[]>();
 const snapshots=new Map([...owned].map(name=>{
  const s=latestLiveByName.get(name),current=!!s&&fresh(s.at);
  const packKnown=current&&validItems(s.inventory),wornKnown=current&&s.equipmentObserved!==false&&validItems(s.equipment);
  const bankKnown=current&&fresh(s.bankAt)&&s.bankAt<=s.at&&validItems(s.bank);
  const counts=(items:any[],canonical:boolean)=>{const m=new Map<number,number>();for(const i of items){const id=canonical?(i.baseId??i.id):i.id,n=(m.get(id)??0)+i.count;if(!integer(n))throw Error('Gear stock overflow');m.set(id,n);}return m;};
  const held=counts([...(packKnown?s.inventory:[]),...(wornKnown?s.equipment:[])],false),bank=counts(bankKnown?s.bank:[],true),stock=new Map<number,number>();
  // A dated bank can precede pack changes. Use the larger independently seen
  // amount, never add potentially repeated stock across these snapshots.
  for(const id of new Set([...held.keys(),...bank.keys()])){
   const count=Math.max(held.get(id)??0,bank.get(id)??0);
   stock.set(id,count);
   if(count>0){let list=holdersByItemId.get(id);if(!list)holdersByItemId.set(id,list=[]);list.push(name);}
  }
  const skill=(name:string)=>{const rows=current&&Array.isArray(s.skills)?s.skills.filter((k:any)=>k?.name===name):[];return rows.length===1&&integer(rows[0].level)&&rows[0].level>=1&&rows[0].level<=99?rows[0].level as number:null;};
  return[name,{stock:[...stock].map(([id,count])=>({id,count})),complete:!!packKnown&&!!wornKnown&&!!bankKnown,skill,at:current?s.at:null,bankAt:bankKnown?s.bankAt:null}] as const;
 }));
 const exact=(key:string,id:number,count=1,equippable:boolean|null=true):GearSlot=>({key,options:[{id,count,preference:0,equippable}]});
 const spent=new Map<string,GearCount[]>();
 const kits=assignments.flatMap(job=>{
  const name=job.account.toLowerCase();if(!owned.has(name))return[];
  const snapshot=snapshots.get(name)!;let slots:GearSlot[];
  const combatTarget=job.script==='scripts/aio-fighter.ts'?(job.args?.[0]??job.env?.TARGET):undefined;
  if(combatTarget==='fire-combat')slots=fireKit(snapshot.skill('Attack'));
  else if(combatTarget==='cow'||(job.script==='scripts/aio-fighter.ts'&&job.env?.TARGET==='cow'&&!combatTarget))slots=[meleeWeaponSlot(snapshot.skill('Attack')),exact('trout',333,2)];
  else if(combatTarget==='ranged-gather'){
   const ranged=snapshot.skill('Ranged');slots=[exact('weapon',841,1,ranged===null?null:ranged>=1),exact('ammo',884,Number(job.env?.AMMO??90)),exact('food',Number(job.env?.FOOD_ID??333),Number(job.env?.FOOD??3))];
  }else return[];
  const reserved=[...reservations.filter(r=>r.account.toLowerCase()===name),...(spent.get(name)??[])];
  const loadout=ownedLoadout(slots,snapshot.stock,reserved,snapshot.complete);
  if(loadout.state==='ready')spent.set(name,[...(spent.get(name)??[]),...loadout.selected]);
  const foreignStock=[...new Set(slots.flatMap(s=>s.options.map(o=>o.id)))].flatMap(id=>{
   const rawHolders=holdersByItemId.get(id);
   if(!rawHolders)return[];
   const holders:string[]=[];
   for(const holder of rawHolders)if(holder!==name)holders.push(displayNameByLower.get(holder)??holder);
   return holders.length?[{id,holders}]:[];
  });
  return[{account:job.account,script:job.script,goal:job.goal??'',at:snapshot.at,bankAt:snapshot.bankAt,loadout,foreignStock,staged:false as const,scope:'Worker input stock only. Does not settle procurement, prove delivery/equip, qualify a route or clear a hold.'}];
 });
const procurement=assignments.filter(j=>owned.has(j.account.toLowerCase())&&isGeBuyJob(j)).map(j=>{
  const itemId=Number(j.env?.ITEM_ID??1331),journal=orderJournals[j.account.toLowerCase()];
  let order:{state:string;at:number|null;age:number|null;accounting:ReturnType<typeof orderAccounting>|null;costBasis:{units:number;coins:number}|null;reason:string}={state:'unknown',at:null,age:null,accounting:null,costBasis:null,reason:'No matching dated private order journal'};
  if(journal)try{
   validateRequest(journal.request);
   if(journal.version!==1||journal.request.actor.toLowerCase()!==j.account.toLowerCase()||journal.request.server!==LIVE_SERVER
    ||journal.request.item!==itemId||journal.request.goal!==(j.env?.ORDER_KEY??'combat-sword')||!Number.isSafeInteger(journal.at)||journal.at<=0||journal.at>now
    ||!['placing','open','cancelling','collecting','settled'].includes(journal.phase))throw Error('Order identity, date or phase mismatch');
   const age=now-journal.at,accounting=orderAccounting(journal),settled=journal.phase==='settled'&&!accounting.outcomeUnresolved;
   if(age>300000&&!settled)order={state:'unknown',at:journal.at,age,accounting:null,costBasis:null,reason:'Pending order journal is stale; current private offer required'};
   else order={state:accounting.outcomeUnresolved?'unknown':age>300000?'historical-settled':journal.phase,at:journal.at,age,accounting,
    costBasis:settled?{units:accounting.acquired,coins:accounting.spent}:null,reason:'Dated journal accounting only; not current assets, delivery or realized profit'};
  }catch(error){order={...order,reason:String(error)};}
  return{account:j.account,goal:j.goal??'',itemId,accepted:false as const,order,scope:'Exact order target is unchanged. Worker kit alternatives never settle this order or its delivery.'};
 });
 return{at:now,staged:false as const,kits,procurement};
}

// Advisory stock only. Possession does not prove reservation, transport, or staging.
export function reconcilePreparation(requirements:Requirement[],statuses:any[],ownedNames:string[],now=Date.now()) {
 const owned=new Set(ownedNames.map(n=>n.toLowerCase())),latest=new Map<string,any>(),newestByAt=new Map<string,any>();
 for(const s of statuses){
  if(typeof s?.name!=='string'||s.server!==LIVE_SERVER||s.practice)continue;
  const name=s.name.toLowerCase();
  const prevAt=newestByAt.get(name);
  if(!prevAt||(s.at??0)>(prevAt.at??0))newestByAt.set(name,s);
  if(!owned.has(name))continue;
  const prior=latest.get(name);
  if(!prior||(s.bankAt??0)>(prior.bankAt??0))latest.set(name,s);
 }
 const uniqueNames=[...new Map(ownedNames.map(name=>[name.toLowerCase(),name])).values()];
 const idsByItemName=new Map<string,Set<number>>();
 const banks=uniqueNames.map(name=>{
  const s=latest.get(name.toLowerCase());
  const valid=s&&Number.isFinite(s.bankAt)&&s.bankAt>0&&s.bankAt<=now&&Array.isArray(s.bank)
   &&s.bank.every((i:any)=>integer(i?.baseId??i?.id)&&typeof i.name==='string'&&integer(i.count)&&i.count>0);
  const state:'unknown'|'recent'|'stale'=!valid?'unknown':now-s.bankAt>300000?'stale':'recent';
  const items=valid?s.bank as {id:number;baseId?:number;name:string;count:number}[]:[];
  const byId=new Map<number,number>();
  for(const i of items){
   const canonical=i.baseId??i.id,itemKey=key(i.name);
   let set=idsByItemName.get(itemKey);
   if(!set)idsByItemName.set(itemKey,set=new Set());
   set.add(canonical);
   byId.set(canonical,(byId.get(canonical)??0)+i.count);
  }
  return{name,at:s?.bankAt??null,state,items,byId};
 });
 const shared=new Map<string|number,Requirement&{resolvedId:number|null}>();
 for(const r of requirements){
  if(!r.item||!integer(r.count)||r.count<1||r.itemId!==undefined&&!integer(r.itemId))throw Error('Invalid supply requirement');
  const name=key(r.item);
  const ids=r.itemId===undefined?(idsByItemName.get(name)??new Set<number>()):new Set([r.itemId]);
  const resolvedId=ids.size===1?[...ids][0]!:null,id=resolvedId??name,prior=shared.get(id);
  const total=(prior?.count??0)+r.count;
  if(!integer(total))throw Error('Supply requirement exceeds safe integer range');
  shared.set(id,{item:prior?.item??r.item,resolvedId,count:total,consumers:[...new Set([...(prior?.consumers??[]),...(r.consumers??[])])]});
 }
 const anyNonRecentBank=banks.some(b=>b.state!=='recent');
 const items=[...shared.values()].map(r=>{
  const unresolved=r.resolvedId===null;
  const holders:Holder[]=unresolved?[]:banks.flatMap(b=>{
   const count=b.byId.get(r.resolvedId!)??0;
   if(!Number.isSafeInteger(count))throw Error('Supply total exceeds safe integer range');
   return count>0&&b.state!=='unknown'?[{name:b.name,count,at:b.at as number,state:b.state}]:[];
  });
  let recentBanked=0,datedBanked=0;
  for(const h of holders){if(h.state==='recent')recentBanked+=h.count;else if(h.state==='stale')datedBanked+=h.count;}
  const state=!unresolved&&recentBanked>=r.count?'covered':unresolved||anyNonRecentBank?'unknown':'short';
  return{item:r.item,consumers:r.consumers,state,itemId:r.resolvedId,required:r.count,recentBanked,datedBanked,shortfall:Math.max(0,r.count-recentBanked),unresolved,holders};
 });
 const readiness=uniqueNames.map(name=>goalReadiness(newestByAt.get(name.toLowerCase()),name,now));
 const routeActors:RouteActor[]=uniqueNames.map(name=>{
  const s=newestByAt.get(name.toLowerCase());
  return{name,server:s?.server,at:s?.at??null,inventory:s?.inventory??null,equipment:s?.equipment??null,equipmentObserved:s?.equipmentObserved===true,skills:s?.skills??null,guildFacts:s?.guildFacts??null,doorStates:s?.doorStates??null};
 });
 return{at:now,staged:false as const,scope:'Advisory selected-route supplies. No reservations or delivery acceptance.',banks:banks.map(({items:_,byId:__,...b})=>b),items,readiness,routeActors};
}

// Bind route stock to this report's dated, owned-bank observations. Never trust
// quantities supplied by a route request, or use stale stock to cover a trip.
export function preparationRoute(report:ReturnType<typeof reconcilePreparation>,model:TravelModel,item:string,request:Omit<SupplyRouteRequest,'stops'>&{stops:Omit<SupplyRouteRequest['stops'][number],'available'>[]}) {
 const row=report.items.find(r=>key(r.item)===key(item));
 const bound={...request,stops:request.stops.map(s=>{
  const holder=row?.holders.find(h=>h.name.toLowerCase()===s.holder.toLowerCase()&&h.state==='recent');
  return {...s,available:holder?.count??null};
 })};
 const gates=routeGateRequirements(model,bound),actor=report.routeActors.find(a=>a.name.toLowerCase()===request.context?.account.toLowerCase());
 const observed=observedRouteResources(actor,request.context?.account,request.context?.server,report.at,gates.flatMap(g=>g.requires.flat()),request.resources?.reserved);
 const budget=gates.length&&observed.resources.held?{...request.budget,coins:Math.min(request.budget.coins,observed.resources.held.coins??0)}:request.budget;
 const stops=gates.length&&!observed.evidence.current?bound.stops.map(s=>({...s,outbound:{...s.outbound,accessible:null},onward:{...s.onward,accessible:null}})):bound.stops;
 // A route without an actor or gates retains the existing declared-budget
 // estimate. Actor-bound routes need the actor's actual coin observation.
 const resources=!gates.length&&!request.context?{...observed.resources,coinsKnown:undefined}:observed.resources;
 return{...supplyRoute(model,{...bound,stops,budget,resources,...(bound.context?{context:{...bound.context,at:report.at}}:{})}),resourceEvidence:observed.evidence};
}

export const SOURCE_HASH_PATHS=[
 'tools/preparation-report.ts',
 'tools/preparation-route-state.ts',
 'tools/goal-readiness.ts',
 'scripts/aio-market.ts',
 'packages/workers/src/market/ge-buy.ts',
 'knowledge/items.json',
 'packages/planner/src/requirements.ts',
 'packages/planner/src/owned-loadout.ts',
 'packages/planner/src/market-progress.ts',
 'packages/planner/src/transport-requirements.ts',
 'packages/core/src/status.ts',
 'packages/core/src/quest-status.ts',
 'packages/core/src/fleet.ts',
 'packages/core/src/fleet-snapshots.ts',
 'packages/fleet/src/fleet-sync.ts',
 'scripts/fleet.ts',
 'swarm.json',
 'packages/planner/src/haggis.ts',
 'packages/planner/src/haggis/model.ts',
 'packages/planner/src/haggis/supplies.ts',
 'packages/planner/src/haggis/schedule.ts',
 'packages/planner/src/supply-bill.ts',
 'packages/planner/src/supply-route.ts',
 'packages/planner/src/travel.ts',
 'packages/planner/src/haggis-boards.json',
 'packages/planner/src/haggis-travel.json',
] as const;

if(import.meta.main){
 if(process.argv.slice(2).some(a=>a==='--help'||a==='-h')){console.log('Usage: bun tools/preparation-report.ts [hiscores.json] [out.json] [route-request.json]');process.exit(0);}
 const root=resolve(import.meta.dir,'..'),snapshot=resolve(process.argv[2]??join(root,'research/hiscores-live.json'));
 const out=resolve(process.argv[3]??join(root,'.practice/joined-plan/preparation.json'));
 if(out===join(root,'.practice/haggis-supplies.json')||out===join(root,'.practice/haggis-go.json'))throw Error('Advisory output cannot replace a launch gate');
 const boards=loadSnapshot(snapshot);
 const opts={mode:'realistic' as const,tricks:new Set(TRICKS),travel:haggisTravel(),force:publicTarget(boards)?REHEARSAL_ROUTE:undefined};
 const activities=haggisActivities(),planResult=scheduleOverall(boards,activities,opts);
 const goals=overallRequirementsFor(activities,opts,planResult);
 const requirements=stagingRequirements(goals.supplies,JSON.parse(readFileSync(join(root,'knowledge/items.json'),'utf8')));
 const {plan,names,statuses,sources,observationSources,inputSources,issues}=readPreparationInputs({base:root});
 const hash=(f:string)=>createHash('sha256').update(readFileSync(f)).digest('hex');
 const stock=reconcilePreparation(requirements,statuses,names);
 const orderJournals:Record<string,ItemOrder>={},orderSources:Record<string,{path:string;sha256:string}>={};
 for(const job of plan.jobs.filter(isGeBuyJob))for(const account of gearJobAccounts(job)){
  const key=job.env?.ORDER_KEY??'combat-sword';
  if(!/^[a-z0-9]{1,12}$/i.test(account)||!/^[a-z0-9_-]{1,64}$/i.test(key)){issues.push('Invalid procurement journal identity');continue;}
  const file=join(root,'.practice/market-orders',createHash('sha256').update(LIVE_SERVER).digest('hex').slice(0,12),account.toLowerCase()+'-'+key+'.json');
  if(!existsSync(file))continue;
  try{orderJournals[account.toLowerCase()]=JSON.parse(readFileSync(file,'utf8'));orderSources[account]={path:file,sha256:hash(file)};}catch{issues.push(account+': unreadable procurement journal');}
 }
 // Optional saved route request: {item, from, to, count, capacity, budget, stops}.
 const requestPath=process.argv[4]?resolve(process.argv[4]):null;
 const request=requestPath?JSON.parse(readFileSync(requestPath,'utf8')):null;
 const route=request?preparationRoute(stock,opts.travel,request.item,request):null;
 const report={...stock,scope:'Advisory Overall route supplies. No reservations or delivery acceptance.',overallFinish:planResult.overallFinish,gear:preparationGear(plan.jobs,statuses,names,Date.now(),[],orderJournals),orderSources,unlocks:goals.unlocks,route,routeSource:requestPath?{path:requestPath,sha256:hash(requestPath)}:null,issues,sources,observationSources,inputSources,snapshot:{path:snapshot,sha256:hash(snapshot)},sourceHashes:Object.fromEntries(SOURCE_HASH_PATHS.map(p=>[p,hash(join(root,p))]))};
 mkdirSync(resolve(out,'..'),{recursive:true});writeFileSync(out,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({output:out,requirements:report.items.length,coveredByRecentBanks:report.items.filter(i=>i.shortfall===0).length,unknownBanks:report.banks.filter(b=>b.state==='unknown').length,staged:false}));
}
