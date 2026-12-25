import { COST_RECEIPTS,netCosts } from './net-costs';
import { gearProgress,questProgress,batchCosts } from './goal-details';
import { SKILLS } from '../planner/src/haggis';
import { xpForLevel } from '../planner/src/curve';
import { overallRival, type Race } from '../planner/src/race-splits';
import { COMBAT_SKILLS, type GoalEvidence, type OwnerGoals } from '../core/src/owner-goals';

export {
    COMBAT_SKILLS,
    type ArmyAccount, type ArmyKill, type CollectionNeed, type CombatSkill, type GoalEvidence, type GoalRank, type OwnerGoals, type SpecialistGoal,
} from '../core/src/owner-goals';

// The joined plan owns goal wording and pause state. Metrics remain separate observations.
export function goalPlan(text: string) {
    const section = text.split(/^## (?:Lanes|Goals and next evidence(?: after resume)?)[ \t]*\r?$/m)[1]?.split(/^## /m)[0] ?? '';
    const titles=['Main Overall','Coverage','Specialist hiscores','Wealth / logistics / GE','Gear / collection','Efficiency / visibility'];
    const rows=section.split('\n').filter(line=>line.trim().startsWith('|')).map(line=>line.split('|').slice(1,-1).map(v=>v.trim()));
    const header=rows.shift()??[],column=(name:string)=>header.findIndex(v=>v.toLowerCase()===name);
    const titleColumn=column('lane')<0?column('goal'):column('lane'),targetColumn=column('target'),nextColumn=column('next'),ownerColumn=column('owner');
    const parsed=titleColumn<0||targetColumn<0||nextColumn<0?[]:rows.map(row=>({title:row[titleColumn]??'',target:row[targetColumn]??'',next:row[nextColumn]??'',...(ownerColumn<0?{}:{owner:row[ownerColumn]??''})})).filter(row=>row.title&&row.target&&row.next);
    // Goal cards use these six positions. Operational lanes such as Autopilot
    // retain their plan ownership without shifting a specialist's goal card.
    const lanes=titles.flatMap(title=>{const row=parsed.find(row=>row.title===title);return row?[row]:[];});
    return { paused: /\*\*Execution paused by the user/.test(text), available: lanes.length === titles.length, lanes };
}

import type { GoalRow } from './goal-types';
export type { GoalRow } from './goal-types';
/**
 * One goal in words: how far it is (`metric`, the lines of `meta`), what is missing (`blocker`) and what comes next.
 * `share` is the part that is done, 0 to 1. `opens` is the panel that shows more.
 */
type Lane = { title:string; metric:string; meta:string; share?:number; blocker:string; next:string; rows:GoalRow[]; opens?:string };
export type GoalInputs = { requirements:{item:string;count:number;itemId?:number}[]|null; items:any[]; quests:any[]; questConstants:string; receipts:Record<string,any> };
const validAt=(at:any,now:number)=>Number.isFinite(at)&&at>0&&at<=now;
const fresh=(at:any,now:number,limit=300000)=>validAt(at,now)&&now-at<limit;
export type QuestPointObservation={points:number;at:number;source:'status'|'hiscores'};
// Quest points are account observations, never a substitute for individual quest flags. Prefer the newest dated
// source, with direct server state winning a tie; an explicit unknown source date cannot borrow another timestamp.
export function questPointObservation(bot:any,now:number):QuestPointObservation|null{
 const server='rs-sdk-demo.fly.dev',name=typeof bot?.name==='string'?bot.name.toLowerCase():'';
 const points=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
 const compatible=(value:any)=>value&&typeof value==='object'&&!value.practice
  &&(!Object.hasOwn(value,'server')||typeof value.server==='string'&&value.server.toLowerCase()===server)
  &&['name','account'].every(key=>!Object.hasOwn(value,key)||typeof value[key]==='string'&&value[key].toLowerCase()===name);
 if(!/^[a-z0-9_ -]{1,12}$/.test(name)||typeof bot.server!=='string'||bot.server.toLowerCase()!==server
  ||!compatible(bot)||!Number.isFinite(now)||now<=0)return null;
 const facts=bot.guildFacts,qp=facts?.varps?.qp;
 let selected:QuestPointObservation|null=compatible(facts)&&points(qp)&&validAt(bot.at,now)?{points:qp,at:bot.at,source:'status'}:null;
 for(const rank of Array.isArray(bot.ranks)?bot.ranks:[]){
  if(rank?.board!=='Quest Points'||!compatible(rank)||!points(rank.level))continue;
  const at=Object.hasOwn(rank,'at')?rank.at:bot.ranksAt;
  if(validAt(at,now)&&(!selected||at>selected.at))selected={points:rank.level,at,source:'hiscores'};
 }
 return selected;
}
const nameKey=(s:string)=>s.trim().toLowerCase().replace(/\s*\(noted\)$/,'').replace(/^feathers$/,'feather').replace(/^headless arrows$/,'headless arrow');
const boardKey=(s:string)=>s.toLowerCase().replace(/^lava maze /,'').replace(/[^a-z]/g,'');
const NUM_FMT=new Intl.NumberFormat('en-US');
const num=(v:number)=>{
 if(!Number.isFinite(v))return '?';
 const rounded=Number(v.toFixed(2));
 return rounded>=0&&rounded<1000&&Number.isInteger(rounded)?String(rounded):NUM_FMT.format(rounded);
};
const SKILL_SET=new Set<string>(SKILLS);
type ItemCatalogIndex={len:number;first:any;last:any;byId:Map<number,any[]>;byDebug:Map<string,any[]>;byName:Map<string,any[]>};
const itemCatalogCache=new WeakMap<any[],ItemCatalogIndex>();
function indexItemCatalog(items:any[]):ItemCatalogIndex{
 const cached=itemCatalogCache.get(items);
 const len=items.length,first=len?items[0]:undefined,last=len?items[len-1]:undefined;
 if(cached&&cached.len===len&&cached.first===first&&cached.last===last)return cached;
 const byId=new Map<number,any[]>(),byDebug=new Map<string,any[]>(),byName=new Map<string,any[]>();
 for(let idx=0;idx<len;idx++){
  const i=items[idx];
  if(!i)continue;
  if(i.id!==undefined){
   let list=byId.get(i.id);
   if(!list){list=[];byId.set(i.id,list);}
   list.push(i);
  }
  if(typeof i.debugname==='string'){
   let list=byDebug.get(i.debugname);
   if(!list){list=[];byDebug.set(i.debugname,list);}
   list.push(i);
  }
  if(typeof i.name==='string'&&Number.isSafeInteger(i.id)){
   const k=nameKey(i.name);
   let list=byName.get(k);
   if(!list){list=[];byName.set(k,list);}
   list.push(i);
  }
 }
 const entry:ItemCatalogIndex={len,first,last,byId,byDebug,byName};
 itemCatalogCache.set(items,entry);
 return entry;
}
let lastQuestConstantsText='',lastQuestConstantsParsed={count:0,maxQP:0};
function parseQuestConstants(text:string):{count:number;maxQP:number}{
 if(text===lastQuestConstantsText)return lastQuestConstantsParsed;
 let count=0,maxQP=0;
 for(const m of text.matchAll(/^\^(\w+)_questpoints\s*=\s*(\d+)/gm)){count++;maxQP+=Number(m[2]);}
 lastQuestConstantsText=text;
 lastQuestConstantsParsed={count,maxQP};
 return lastQuestConstantsParsed;
}
// Pinned catalog debug names distinguish tutorial/fake items and unstrung bows.
const supplyAliases:Record<string,string>={'pot of flour':'pot_flour','raw shrimps':'raw_shrimp',coins:'coins',logs:'logs','magic shortbow':'magic_shortbow','yew shortbow':'yew_shortbow','dragonfire shield (quest)':'antidragonbreathshield',...Object.fromEntries(['guam','harralander','ranarr','irit','avantoe','kwuarm'].map(h=>[h+' potion (unf)',h+'vial']))};
export const GOAL_RECEIPTS={
 ...COST_RECEIPTS,
 delivery:'.practice/joined-plan/batch-native-proof.json',
 production:'.practice/joined-plan/production-repeat-completed.json',
 apron:'.practice/joined-plan/apron-native-proof.json',
 guildPractice:'.practice/joined-plan/guild-packed-proof.json',
 guildLive:'.practice/joined-plan/guild-packed-native-proof.json',
 combat:'.practice/joined-plan/combat-block-review.json',
 rune:'.practice/recovery-20261025/MineYourBiz-qualification/native-reset-quest-proof.json',
};

const some=(names:readonly string[],max=3)=>names.slice(0,max).join(', ')+(names.length>max?` and ${names.length-max} more`:'');
const lines=(...parts:(string|false|null|undefined)[])=>parts.filter(Boolean).join('\n');
const RUN_STATE={playing:'plays',held:'is on hold',offline:'is offline',done:'is finished'};

/** The race in a few lines. The numbers are those of the race reader (packages/planner/src/race-splits.ts); the Race panel shows the rest. */
function raceCard(race:Race|null|undefined):Lane{
 const run=race?.runs.find(r=>r.state==='playing')??race?.runs.find(r=>r.state!=='done'),target=race?.target;
 // The hiscores name a run that ended up to an hour later. Its own files give its score at once.
 const best=[race?.best??null,...(race?.runs??[]).filter(r=>r.state==='done')].reduce<{account:string;score:number}|null>((b,r)=>r?.score!=null&&(!b||r.score<b.score)?{account:r.account,score:r.score}:b,null);
 const card={title:'Iron Man race',opens:'race',rows:(race?.finished??[]).map((f):GoalRow=>({label:f.account,value:`score ${num(f.score)}${f.rank?` · Overall rank ${f.rank}`:''}`,source:'packages/planner/src/race-splits.ts'}))};
 if(!run)return{...card,metric:'No run is in play',meta:best?`Our best run is ${best.account}, with a score of ${num(best.score)}.`:'',blocker:'',next:'A new run shows here when it starts.'};
 const {rank}=overallRival(race!,run.account),final=run.splits.some(x=>x.id==='overall'&&x.state==='done');
 const off=(n:number)=>`${num(Math.abs(n))} ticks ${n<0?'ahead of':'behind'} rank ${rank}`,near=run.miss==null?'':`, give or take ${num(run.miss)}`;
 const close=run.toBeat!=null&&run.miss!=null&&Math.abs(run.toBeat)<run.miss,closing=run.splits.find(x=>x.state==='next'),open=run.splits.filter(x=>x.state!=='done').map(x=>x.label);
 return{...card,metric:`${run.done} of ${run.splits.length} boards`,share:run.done/run.splits.length,
  meta:lines(`${run.account} ${RUN_STATE[run.state]}.`,
   run.toBeat!=null&&target&&(final?`Overall is finished${rank===2?' at rank 1':''}, ${off(run.toBeat)}.`:close?`Overall is too close to call: the forecast is ${off(run.toBeat)}${near}.`:`The forecast for Overall is ${off(run.toBeat)}${near}.`),
   run.delta!=null&&best&&`The forecast score is ${num(Math.abs(run.delta))} ${run.delta<0?'better':'worse'} than our best run, ${best.account}.`),
  blocker:open.length?`${some(open,4)}${open.length>4?' boards':''}.`:'',
  next:closing?`${closing.label} closes${closing.ticks==null?'':` at about ${num(closing.ticks)} ticks`}.`:''};
}

function ownerGoalCards(state:any):Lane[]|null{
 const g=state.scoreboard?.goals as OwnerGoals|undefined,now=state.now;
 if(g?.version!==1||!validAt(g.at,now)||!g.main||!Array.isArray(g.specialists?.targets)||!Array.isArray(g.specialists.rank1s)
  ||!Array.isArray(g.quests?.remaining)||!Array.isArray(g.collection?.missing)||!Array.isArray(g.army?.roster)||!Array.isArray(g.army.accounts))return null;
 const row=(label:string,value:unknown,source:string,at?:number|null,tone:GoalRow['tone']='dm'):GoalRow=>({label,value:String(value),source,...(validAt(at,now)?{at:at!}:{}),tone});
 const source=(e:GoalEvidence[]|undefined)=>{
  const list=[...new Set((e??[]).map(x=>x.source).filter(Boolean))];
  if(!list.length)return '.practice/live/fleet-state.json';
  return list.length>6?`${list.slice(0,4).join('; ')}; +${list.length-4} more`:list.join('; ');
 };
 const at=(e:GoalEvidence[]|undefined)=>(e??[]).find(e=>validAt(e.at,now))?.at;
 // What a file behind a card does not prove, and one row for the files that have no gap.
 const proof=(e:GoalEvidence[]|undefined)=>{
  const read=(e??[]).filter(x=>!x.gap),age=Math.max(0,...read.flatMap(x=>validAt(x.at,now)?[now-x.at!]:[]));
  return[...(e??[]).filter(x=>x.gap).map(x=>row(x.gap!,'',x.source,x.at,'warn')),...(read.length?[row(read.length===1?'1 file read':`${read.length} files read`,age<36e5?'':`${read.length===1?'':'the oldest is '}${age<1296e5?`${Math.round(age/36e5)} hours`:`${Math.round(age/864e5)} days`} old`,source(read))]:[])];
 };
 const named=new Map<string,string>((state.bots??[]).map((b:any)=>[String(b.name).toLowerCase(),b.name])),who=(name:string)=>named.get(name.toLowerCase())??name;
 const pause=state.objectives?.paused?'After the pause: ':'';
 const mainAccount=(state.bots??[]).find((b:any)=>b.main),name=mainAccount?.name??'Haggis',m=g.main;
 const seen=validAt(m.rankAt,now)&&m.rank!==null,recent=seen&&fresh(m.rankAt!,now,3_600_000),won=recent&&m.rank1===true;
 const held=g.specialists.rank1s.filter(r=>fresh(r.at,now,3_600_000)),boardsHeld=new Set(held.map(r=>r.board.toLowerCase())).size;
 const targets=g.specialists.targets,ready=targets.filter(t=>(t.marginTicks??0)>0).sort((a,b)=>b.marginTicks!-a.marginTicks!)[0],noPlan=targets.filter(t=>t.marginTicks===null).length;
 // The closest one that is too slow, by its share of the record.
 const behind=targets.filter(t=>t.marginTicks!==null&&t.marginTicks<=0).sort((a,b)=>b.marginTicks!/(b.recordTicks||1)-a.marginTicks!/(a.recordTicks||1));
 const short=g.collection.missing,old=short.filter(s=>s.verifyOwned).length,supply=short[0];
 const use=(consumer:string)=>{const [kind,account,kit]=consumer.split(';')[0]!.trim().split(':');return kind==='army'&&account?`the ${kit?kit+' ':''}kit of ${who(account)}`:kind==='main Overall'?`the Overall route of ${name}`:consumer;};
 const levels=(a:OwnerGoals['army']['accounts'][number])=>COMBAT_SKILLS.filter(skill=>a.levels[skill]!==99).map(skill=>a.levels[skill]===null?`${skill} not read`:`${skill} ${a.levels[skill]}`).join(', ');
 const nextArmy=g.army.accounts.filter(a=>!a.maxed).sort((a,b)=>a.missingLevels-b.missingLevels)[0];
 return[
  raceCard(state.splits),
  {title:'Rank 1 in Overall',metric:seen?`${name} is rank ${num(m.rank!)}`:validAt(mainAccount?.at,now)?`${name} has no rank yet`:`${name} has not started`,
   meta:lines(seen&&!recent&&'That rank is old.',m.recordTicks!==null&&`Rank 1 is ${num(m.recordTicks)} ticks. The target is ${num(m.launchTargetTicks!)}, 2% better.`),
   blocker:won?'':m.recordTicks===null?'The time of rank 1 is not read.':m.modelTicks===null?'The plan has no time for Overall, because it does not cover every skill yet.':m.gapTicks?`The plan takes ${num(m.modelTicks)} ticks, ${num(m.gapTicks)} too many.`:'',
   next:pause+(won?'Keep the rank.':m.recordTicks===null?'Read the high scores again.':m.modelTicks===null?'Add the missing skills to the plan.':m.gapTicks?`Cut ${num(m.gapTicks)} ticks from the plan, then play the whole route on practice.`:'Play the whole route on practice, then start the run.'),
   rows:[...(m.recordTicks===null?[]:[row('Rank 1',`${num(m.recordTicks)} ticks`,source(m.evidence),at(m.evidence))]),...(m.modelTicks===null?[]:[row('Plan',`${num(m.modelTicks)} ticks`,source(m.evidence),at(m.evidence))]),...proof(m.evidence)]},
  {title:'Skill boards',metric:boardsHeld?`${boardsHeld} at rank 1`:'None at rank 1 yet',meta:targets.length?`${targets.length===1?'One account goes':`${targets.length} accounts each go`} for one skill board.`:'',opens:'boards',
   blocker:!targets.length?'No account is named for a board.':ready?'':lines('No plan beats its record yet.',behind.length>0&&`${behind.length===1?'One is':`${behind.length} are`} too slow${noPlan?`, ${noPlan} have no plan`:''}.`).replace('\n',' '),
   next:!targets.length?'':pause+(ready?`${who(ready.account)} on ${ready.board}: the plan is ${num(ready.marginTicks!)} ticks under the record. Prove it on practice.`:behind[0]?`${who(behind[0].account)} on ${behind[0].board} is the closest, ${num(-behind[0].marginTicks!)} ticks over the record. Cut its plan.`:'Make a plan for the first board.'),
   rows:[...held.map(r=>row(`${r.board} · ${who(r.account)}`,'rank 1',r.source,r.at,'good')),...targets.map(t=>row(`${t.board} · ${who(t.account)}`,[t.planTicks===null?'no plan':`plan ${num(t.planTicks)}`,t.rehearsalTicks!==null&&`practice ${num(t.rehearsalTicks)}`,t.recordTicks!==null&&`record ${num(t.recordTicks)}`].filter(Boolean).join(' · '),source(t.evidence),at(t.evidence),t.marginTicks!==null&&t.marginTicks>0?'good':'dm')),...proof(g.specialists.evidence)]},
  {title:'Every quest',metric:g.quests.total?`${g.quests.complete} of ${g.quests.total}`:'No quest list',...(g.quests.total?{share:g.quests.complete/g.quests.total}:{}),meta:g.quests.total&&!g.quests.remaining.length?'Each quest is done by at least one of our accounts.':'',
   blocker:g.quests.remaining.length?`${some(g.quests.remaining)}.`:'',next:g.quests.remaining[0]?`${pause}Finish ${g.quests.remaining[0]}.`:'',
   rows:[...g.quests.remaining.map(quest=>row(quest,'not done',source(g.quests.evidence),undefined,'warn')),...proof(g.quests.evidence)]},
  {title:'Items and gear',metric:`${g.collection.held} of ${g.collection.targets} supplies`,...(g.collection.targets?{share:g.collection.held/g.collection.targets}:{}),meta:'These are the supplies that our routes and kits name.',opens:'stock',
   blocker:[short.length&&`${short.length===1?'One supply is':`${short.length} supplies are`} short${old?`, and ${old===short.length?'all':old} of them stood in a bank at the last look`:''}.`,!g.collection.scopeKnown&&'The full list of useful items and best gear is not made yet.'].filter(Boolean).join(' '),
   next:!supply?'':pause+(supply.verifyOwned?`Check that the ${num(supply.verifyOwned)} ${supply.item} still stand in the bank, for ${use(supply.consumer)}.`:`Get ${num(Math.max(0,supply.need-supply.owned))} ${supply.item} for ${use(supply.consumer)}.`),
   rows:[...short.map(s=>row(s.item,`${num(s.owned)} of ${num(s.need)}${s.verifyOwned?` · ${num(s.verifyOwned)} at the last look`:''}`,s.consumer,undefined,'warn')),...proof(g.collection.evidence)]},
  {title:'PK army',metric:g.army.roster.length?`${g.army.maxed} of ${g.army.roster.length} maxed`:'No account is named',...(g.army.roster.length?{share:g.army.maxed/g.army.roster.length}:{}),
   meta:lines('Maxed is 99 in the seven combat skills.',g.army.creditedKills!==null&&`The army has ${num(g.army.creditedKills)} proved player kills.`),
   blocker:g.army.wildernessControl===null?'Nothing measures yet who holds the Wilderness.':'',
   next:nextArmy?`${pause}${who(nextArmy.account)} is the closest: ${levels(nextArmy)}.`:'',
   rows:[...g.army.accounts.map(a=>row(who(a.account),a.maxed?'maxed':levels(a),source(g.army.evidence),a.at,a.maxed?'good':'warn')),...proof(g.army.evidence)]},
 ];
}

// Pure, read-only projection. Historical receipts never become current staging or live promotion.
/** The goal cards of the page. They read files that other programs write, and a wrong record in one must not hold the rest of the page. */
export function goalCards(state:any,input:GoalInputs):Lane[]{
 try{return goalProgress(state,input);}
 catch(error){return[{title:'Goals',metric:'Not known',meta:'',blocker:`A record behind these cards is wrong: ${error instanceof Error?error.message:String(error)}`,next:'Repair the record, or the program that writes it.',rows:[]}];}
}

export function goalProgress(state:any,input:GoalInputs):Lane[]{
 const owner=ownerGoalCards(state);if(owner)return owner;
 input={...input,items:Array.isArray(input.items)?input.items:[],quests:Array.isArray(input.quests)?input.quests:[],questConstants:typeof input.questConstants==='string'?input.questConstants:'',receipts:input.receipts??{}};
 const now=state.now,bots=(state.bots??[]).filter((b:any)=>!b.practice&&!b.reserved&&b.server==='rs-sdk-demo.fly.dev'),owned=new Set<string>(bots.map((b:any)=>String(b.name).toLowerCase()));
 const row=(label:string,value:unknown,source:string,at?:number,tone?:GoalRow['tone']):GoalRow=>({label,value:String(value),source,...(validAt(at,now)?{at}:{}),tone});
 const statusPath=(b:any)=>`.practice/status/${b.name}.json`;
 const snapshotBots=bots.filter((b:any)=>validAt(b.at,now)),banks=bots.filter((b:any)=>validAt(b.bankAt,now)&&Array.isArray(b.bank)&&b.bank.every((i:any)=>i&&Number.isSafeInteger(i.baseId??i.id)&&Number.isSafeInteger(i.count)&&i.count>0));
 const catalogIdx=indexItemCatalog(input.items);
 const demand=new Map<string|number,{item:string;count:number;id:number|null}>();
 for(const r of input.requirements??[]){
  const key=nameKey(r.item),alias=supplyAliases[key];
  const matches=r.itemId!==undefined?(catalogIdx.byId.get(r.itemId)??[])
   :alias?(catalogIdx.byDebug.get(alias)??[]):(catalogIdx.byName.get(key)??[]);
  const id=matches.length===1&&Number.isSafeInteger(matches[0].id)?matches[0].id:null;
  const pool=id??key,prior=demand.get(pool);
  demand.set(pool,{item:prior?.item??r.item,count:(prior?.count??0)+r.count,id});
 }
 const holdersById=new Map<number,{name:string;count:number;at:number;recent:boolean}[]>();
 if(demand.size){
  for(let bi=0;bi<banks.length;bi++){
   const b=banks[bi],isRecent=fresh(b.bankAt,now);
   const perBank=new Map<number,number>();
   for(let ii=0;ii<b.bank.length;ii++){
    const it=b.bank[ii];
    const id=it.baseId??it.id;
    perBank.set(id,(perBank.get(id)??0)+it.count);
   }
   for(const [id,count] of perBank){
    if(!count)continue;
    let list=holdersById.get(id);
    if(!list){list=[];holdersById.set(id,list);}
    list.push({name:b.name,count,at:b.bankAt,recent:isRecent});
   }
  }
 }
 const supply=[...demand.values()].map(r=>{
  const {id}=r;
  const holders=id===null?[]:(holdersById.get(id)??[]);
  let recent=0,old=0;
  for(let hi=0;hi<holders.length;hi++){const h=holders[hi]!;if(h.recent)recent+=h.count;else old+=h.count;}
  return {...r,id,holders,recent,old,missing:Math.max(0,r.count-recent)};
 });
 const covered=supply.filter(r=>r.id!==null&&r.missing===0),unresolved=supply.filter(r=>r.id===null),short=supply.filter(r=>r.id!==null&&r.missing>0);
 const r=input.receipts,net=netCosts(r,owned,now),d=r.delivery,p=r.production,ps=p?.status;
 const recipients=Array.isArray(d?.result?.results)?d.result.results:[];
 const deliveryOK=validAt(d?.at,now)&&d.ok===true&&d.result?.ok===true&&!d.timedOut&&recipients.length>0&&new Set(recipients.map((x:any)=>x?.name)).size===recipients.length&&recipients.every((x:any)=>x&&owned.has(String(x.name).toLowerCase())&&Number.isSafeInteger(x.target)&&x.target>0&&Number.isSafeInteger(x.result?.incoming)&&x.result.incoming>=x.target)&&Array.isArray(d.after)&&d.after.length>0&&d.after.every((b:any)=>b?.server==='rs-sdk-demo.fly.dev'&&owned.has(String(b.name).toLowerCase()));
 const matchedDelivery=deliveryOK&&recipients.every((x:any)=>d.after.some((b:any)=>String(b.name).toLowerCase()===String(x.name).toLowerCase()&&validAt(b.at,now)&&Array.isArray(b.bank)&&b.bank.some((i:any)=>i&&(i.baseId??i.id)===333&&Number.isSafeInteger(i.count)&&i.count>=x.result.incoming)));
 const delivered=matchedDelivery?recipients.reduce((n:number,x:any)=>n+x.result.incoming,0):null;
 const lines=Array.isArray(p?.logTail)?p.logTail:[],result=lines.find((s:string)=>/^RESULT ok\b/.test(s))??'';
 const counter=(key:string)=>{const m=result.match(new RegExp('(?:^|\\s)'+key+'=(\\d+(?:\\.\\d+)?)\\b'));return m?Number(m[1]):null;};
 const ticks=counter('ticks'),banked=counter('banked');
 const productionOK=validAt(p?.at,now)&&validAt(ps?.at,now)&&ps?.server==='rs-sdk-demo.fly.dev'&&owned.has(String(ps?.name).toLowerCase())&&/^ok\b/.test(ps?.result??'')&&lines.includes('LOGOUT logged-out')&&/\bdied=false\b/.test(result)&&ticks!==null&&ticks>0&&banked!==null&&banked>0;
 const rate=productionOK?banked!/ticks!:null;
 const paused=(state.objectives?.paused)?'After resume: ':'';
 const needs=bots.filter((b:any)=>['blocked','failed','died'].includes(b.operation));
 const fleetRows=[...net.rows,row('Owned delivery',matchedDelivery?`${num(delivered!)} fish → ${recipients.length} recipients`:'No accepted record',GOAL_RECEIPTS.delivery,d?.at,matchedDelivery?'good':'warn'),row('Completed production',productionOK?`${num(banked!)} coins banked / ${num(ticks!)} ticks`:'No accepted record',GOAL_RECEIPTS.production,p?.at,productionOK?'good':'warn'),row('Food consumed',productionOK?`${counter('eaten')??'?'} · cost not valued`:'unknown',GOAL_RECEIPTS.production,p?.at),row('Fire Giant repeat',validAt(Date.parse(r.combat?.at),now)&&r.combat?.result?`${r.combat.result.creditedKills} credited kills · ${r.combat.result.eaten} food consumed`:'unknown',GOAL_RECEIPTS.combat,Date.parse(r.combat?.at), 'warn'),row('Full replenishment loop','Unproved', 'docs/plans/joined-plan.md',undefined,'warn'),...needs.map((b:any)=>row(b.name,b.planJob?.state||b.operation,statusPath(b),b.at,'warn'))];
 const gearTarget=gearProgress(bots,input.items,now),questFlags=questProgress(bots,now),costs=batchCosts(counter,productionOK,p?.at);
 const gear=snapshotBots.filter((b:any)=>Array.isArray(b.equipment));
 const collectionRows=[...gearTarget.rows,row('Route inputs covered',input.requirements?`${covered.length}/${supply.length} by recent banks`:'Model unavailable','packages/planner/src/haggis-boards.json'),row('Unresolved input IDs',unresolved.length,'knowledge/items.json',undefined,unresolved.length?'warn':'dm'),row('Bank observations',`${banks.filter((b:any)=>fresh(b.bankAt,now)).length} recent · ${banks.length} known / ${bots.length} owned`,'.practice/status'),row('Gear snapshots',`${gear.length}/${bots.length} accounts · ${gear.filter((b:any)=>fresh(b.at,now)).length} recent`,'.practice/status'),...supply.map(s=>row(s.item,s.id===null?'ID unresolved':`${num(s.recent)}/${num(s.count)} recent · ${num(s.old)} old`,'packages/planner/src/haggis-boards.json; '+s.holders.map((h:any)=>`.practice/status/${h.name}.json`).join(', '),s.holders.length?Math.min(...s.holders.map((h:any)=>h.at)):undefined,s.id===null||s.missing>0?'warn':'good')),...gear.map((b:any)=>row(`${b.name} gear`,b.equipment.map((i:any)=>i?.name).join(', ')||'observed empty',statusPath(b),b.at)),row('Useful / rare target set','Undefined; route inputs are only a subset','docs/plans/joined-plan.md',undefined,'warn')];
 const {count:sourceQPCount,maxQP}=parseQuestConstants(input.questConstants),parsedQP=input.quests.reduce((n,q)=>n+(Number(q?.questPoints)||0),0);
 const bestBySkill=new Map<string,any>();
 let pairs=0;
 for(let bi=0;bi<snapshotBots.length;bi++){
  const b=snapshotBots[bi],skillsList=b.skills;
  if(!Array.isArray(skillsList))continue;
  for(let si=0;si<skillsList.length;si++){
   const s=skillsList[si];
   const low=typeof s?.name==='string'?s.name.toLowerCase():'';
   if(!low||!SKILL_SET.has(low))continue;
   if(s.level>=99)pairs++;
   if(Number.isFinite(s.level)&&Number.isFinite(s.xp)){
    const cur=bestBySkill.get(low);
    if(!cur||s.level>cur.level||(s.level===cur.level&&s.xp>cur.xp))bestBySkill.set(low,{...s,account:b.name,at:b.at});
   }
  }
 }
 const skillRows=SKILLS.map(skill=>({skill,best:bestBySkill.get(skill)}));
 const maxed=skillRows.filter(s=>s.best?.level>=99);

 const qp=bots.flatMap((b:any)=>{const value=questPointObservation(b,now);return value?[{name:b.name,...value,
  path:value.source==='hiscores'?'hiscore snapshot':b.remote||b.snapshotOnly?`fleet/snapshots/${b.side??'unknown'}.json`:statusPath(b)}]:[];});
 const a=r.apron,g=r.guildPractice,gl=r.guildLive;
 const apronOK=validAt(a?.at,now)&&a.ok===true&&a.assetCheck===true&&a.code===0&&a.after?.server==='rs-sdk-demo.fly.dev'&&owned.has(String(a.after?.name).toLowerCase())&&Array.isArray(a.result?.bank?.items)&&a.result.bank.items.some((i:any)=>i&&i.id===1757&&i.count>0);
 const practiceOK=g?.ok===true&&g.code===0&&g.assetCheck===true&&g.result?.gained>0&&validAt(g.result?.bankAfter?.at,now);
 const liveGuild=validAt(gl?.at,now)&&gl.ok===false?'failed / stopped':'unproved';
 const questRows=[...questFlags.rows.slice(0,2),row('Reward extract',`${input.quests.length}/${sourceQPCount||'?'} · ${parsedQP}/${maxQP||'?'} QP`,'knowledge/quests.json; vendor/rs-sdk/server/content/scripts/general/configs/quest.constant',undefined,input.quests.length!==sourceQPCount?'warn':'dm'),row('Rune Mysteries · live',r.rune?.ok===false&&validAt(r.rune?.status?.at,now)?r.rune.status.result:'No accepted completion',GOAL_RECEIPTS.rune,r.rune?.status?.at,'warn'),...questFlags.rows.slice(2),...qp.map((q:any)=>row(`${q.name} recorded QP`,`${q.points}/${maxQP||'?'} · not a quest census`,q.path,q.at)),row('99s observed',`${pairs} skill-account pairs · ${maxed.length}/${SKILLS.length} skill types`,'.practice/status'),row('Brown apron',apronOK?'acquired + banked live':'unproved',GOAL_RECEIPTS.apron,a?.at,apronOK?'good':'warn'),row('Guild chain · practice',practiceOK?`${g.result.gained} ore · cloned inputs`:'unproved',GOAL_RECEIPTS.guildPractice,g?.result?.bankAfter?.at,practiceOK?'good':'warn'),row('Guild chain · live',liveGuild,GOAL_RECEIPTS.guildLive,gl?.at,'warn'),...skillRows.map(s=>row(s.skill,s.best?`${s.best.level}/99 · ${s.best.account} · ${num(Math.max(0,xpForLevel(99)-s.best.xp))} XP left`:'no observation',s.best?`.practice/status/${s.best.account}.json`:'.practice/status',s.best?.at,s.best?.level>=99?'good':'dm'))];
 const bestRankByBoardKey=new Map<string,any>();
 for(let bi=0;bi<bots.length;bi++){
  const acct=bots[bi],acctRanks=acct.ranks;
  if(!Array.isArray(acctRanks))continue;
  for(let ri=0;ri<acctRanks.length;ri++){
   const x=acctRanks[ri];
   const at=x?.at??acct.ranksAt;
   if(!x||!fresh(at,now,600000)||!Number.isSafeInteger(x.rank)||x.rank<=0)continue;
   const bk=boardKey(x.board);
   const cur=bestRankByBoardKey.get(bk);
   if(!cur||x.rank<cur.rank)bestRankByBoardKey.set(bk,{...x,account:acct.name,at});
  }
 }
 const specialist=(state.boards??[]).map((b:any)=>({board:b.board,best:bestRankByBoardKey.get(boardKey(b.board)),top:b.top,kind:b.kind,cutoff:b.cutoff}));
 const known=specialist.filter((s:any)=>s.best),first=known.filter((s:any)=>s.best.rank===1),contender=known.filter((s:any)=>s.best.rank>1).sort((a:any,b:any)=>a.best.rank-b.best.rank)[0];
 const rankRows=specialist.map((s:any)=>row(s.board,s.best?`#${s.best.rank} · ${s.best.account} · level ${s.best.level}`:s.kind==='value'?(s.cutoff?`Not in the top ${s.cutoff.rank} (#${s.cutoff.rank} holds ${s.cutoff.text})`:'Board not read'):'Recent rank missing',s.best?'hiscore snapshot':'packages/dashboard/server.ts',s.best?.at,s.best?'dm':'warn'));
 const race=state.race,overall=race?.rows?.find((x:any)=>x.id==='overall'),gates=state.gates,passes=gates?.valid?gates.gates.filter((g:any)=>g.pass).length:null;
 const mainRows=[row('Overall model',overall?`${num(overall.real.finish)} / ${num(overall.deadline)} ticks`:'unavailable','packages/planner/src/haggis.ts',race?.sourceAt,'warn'),row('Model wins',`${race?.wins??'?'}/${race?.rows?.length??'?'} · not recorded wins`,'packages/planner/src/haggis.ts',race?.sourceAt),row('Unmeasured inputs',race?.unmeasured??'?','packages/planner/src/haggis-boards.json'),row('Route supply coverage',`${covered.length}/${supply.length} recent · not reserved`,'packages/planner/src/haggis-boards.json'),...(gates?.gates??[]).map((g:any)=>row(g.name,g.detail,'.practice/haggis-readiness.json',gates?.at,g.pass?'good':'warn'))];
 const efficiencyRows=[...net.rows,...(net.valid?[]:costs.rows),row('Saved gross coin rate',rate!==null?`${num(rate)} coins / tick`:'unknown',GOAL_RECEIPTS.production,p?.at,rate!==null?'good':'warn'),row('Recorded bank output',productionOK?`${num(banked!)} coins · ${num(ticks!)} ticks`:'unknown',GOAL_RECEIPTS.production,p?.at),...bots.filter((b:any)=>fresh(b.at,now,20000)&&b.operation==='observed'&&b.ledger).map((b:any)=>{const t=Object.values(b.ledger).reduce((n:number,v:any)=>n+(Number(v)||0),0);return row(b.name,t?`${num(100*(b.ledger.idle??0)/t)}% unchanged / ${num(t)} ticks`:'no ledger',statusPath(b),b.at);}),row('Matched comparison','No matched baseline linked in current plan','docs/plans/joined-plan.md',undefined,'warn')];
 return [
  {title:'Fleet & wealth',metric:net.valid?`${net.net!>=0?'+':''}${num(net.net!)}`:delivered===null?'No proof':`${num(delivered)} fish`,meta:net.valid?'saved net cash · food cost unknown':matchedDelivery?`${recipients.length} recipients · saved live proof`:'Delivery evidence missing',blocker:net.valid?`Opening food cost unknown; ${Math.abs(net.eaten!-net.fishUsed!)} eat event differs from stock depletion.`:'Net resources counted; food/support costs unallocated; full refill cycle unproved.',next:net.valid?'Trace opening food acquisition and the one-item depletion mismatch.':paused+'Bind food lot, NPC spend and support ticks to one refill cycle.',rows:fleetRows},
  {title:'Collection & gear',metric:input.requirements?`${covered.length}/${supply.length}`:'Unknown',meta:`route inputs · gear ${gearTarget.held}/${gearTarget.total} recent`,blocker:`${unresolved.length} input IDs unresolved; full collection target undefined; scoring set mapped, combat fit unproved.`,next:unresolved.length?`Resolve ${unresolved[0]!.item} to exact item IDs.`:short.length?`Plan ${num(short[0]!.missing)} ${short[0]!.item}; reserve operating stock first.`:'Define the useful/rare item target set and gear requirements.',rows:collectionRows},
  {title:'Quests · unlocks · 99s',metric:`${maxed.length}/${SKILLS.length} at 99`,meta:`best skill levels · journals ${questFlags.observed}/${bots.length}`,blocker:`${questFlags.observed}/${bots.length} account journals observed; live guild unproved. ${sourceQPCount?'Reward extract omits '+Math.max(0,sourceQPCount-input.quests.length)+' rules.':'Quest source unavailable.'}`,next:questFlags.observed?'Review unknown quest flags and blocked unlocks.':'Passive journal capture is ready; keep existing sessions untouched.',rows:questRows},
  {title:'Specialist hiscores',metric:known.length?`${first.length} #1`:'Unknown',meta:`${known.length}/${specialist.length} recent owned board ranks`,blocker:'Tie acceptance unverified.',next:contender?`Assess ${contender.best.account} on ${contender.board} (#${contender.best.rank}); plan a matched practice route.`:'Refresh owned rank coverage before choosing a contender.',rows:[row('Candidate by current rank',contender?`${contender.board} · #${contender.best.rank}`:'unknown','hiscore snapshot',contender?.best.at),...rankRows]},
  {title:'Main Overall',metric:overall?.real.slack<0?`${num(-overall.real.slack)} late`:passes===null?'No check':`${passes}/5 checks`,meta:overall?.real.slack<0?'model ticks · not a measured run':'launch checks · not goal completion',blocker:`${race?.unmeasured??'?'} unmeasured inputs; staging/rehearsals must pass the gate.`,next:race?.unmeasured?'Plan measurement of the largest unresolved shared-clock input.':'Inspect failed launch checks; keep main offline.',rows:mainRows},
  {title:'Tick efficiency',metric:rate===null?'Unknown':`${num(rate)} c/t`,meta:'saved cash rate · supply costs unallocated',blocker:net.valid?'Cash costs reconciled; opening food cost and full producer time unknown.':'Net-cost allocation incomplete: food lot and support work not linked.',next:net.valid?'Reconcile the opening food lot; keep full net profit unknown.':'Link consumed food to producer spend and courier receipt; exclude owned transfers.',rows:efficiencyRows}
 ];
}
