// The two files the hosted dashboard (rs-fleet-command) reads, from the local dashboard server's own state
// (server.ts /api/state) and its operator metadata (/api/control). control.json is for the signed-in owner;
// public.json is a whitelist of the same data (see publicView).
import { createHash } from 'node:crypto';
import { playerKey } from './player-name';
import {priceName,projectItemPrices,type ItemPrice,type ItemPrices,type PriceIdentity} from './item-prices';
import {examineName,projectItemExamine,type ExamineTables} from './item-examine';
import {isProtectedIronmanName} from '../core/src/ironman-accounts';
import publicBoards from '../planner/src/public-hiscores.json';
import type {Race} from '../planner/src/race-splits';

// The main account: the dashboard shows it by name like every other account, but does not control it
// (operator-control.ts, publish-commands.ts).
export const MAIN_ACCOUNT='Haggis';
export const WHY_LIMIT=400,DETAIL_LIMIT=300,FINISHED_KEEP=200;

// Planned chains and defects are summarized for the owner; the public keeps only counts and availability.
// Texts are capped, and only the newest FINISHED_KEEP finished entries travel.
function trimQueue(queue:any){
 if(!Array.isArray(queue?.tasks))return queue;
 const all=queue.tasks.map((t:any)=>{
  const next:any={...t,why:String(t.why??'').slice(0,WHY_LIMIT)};
  const d=t.detail?String(t.detail).slice(0,DETAIL_LIMIT):'';
  if(d)next.detail=d;else delete next.detail;
  return next;
 });
 const open=all.filter((t:any)=>t.status==='running'||t.status==='pending');
 const finished=all.filter((t:any)=>t.status!=='running'&&t.status!=='pending').sort((a:any,b:any)=>(b.finishedAt??b.createdAt??0)-(a.finishedAt??a.createdAt??0)).slice(0,FINISHED_KEEP);
 return {...queue,tasks:[...open,...finished]};
}
export function trimState(state:any){
 const hasCoord=Array.isArray(state?.coordination?.tasks);
 const hasBrain=Array.isArray(state?.brain?.tasks);
 if(!hasCoord&&!hasBrain)return state;
 const same=hasCoord&&hasBrain&&state.brain===state.coordination;
 const coordination=hasCoord?trimQueue(state.coordination):state.coordination;
 const brain=same?coordination:hasBrain?trimQueue(state.brain):state.brain;
 return {...state,...(hasCoord?{coordination}:{}),...(hasBrain?{brain}:{})};
}
const FALSE_DEFAULTS=['practice','reserved','main','roleInferred','processActive','training','production','remote','bounded'] as const;
const EMPTY_DEFAULTS=['ground'] as const;
const NULL_DEFAULTS=['action','eta','finish','pace','lastRes','xpPerTick','xpPerHour','xpLeft','goalNow','goalXp','ranksAt','bankAt','questsAt','phaseSince','snapshotAt','uptime','death','outcome','flow','planJob','job','lastSeen','live'] as const;
function compactItemList(list:any){
 if(!Array.isArray(list))return list;
 let out:any[]|null=null;
 for(let i=0;i<list.length;i++){
  const it=list[i];
  if(it&&typeof it==='object'&&'baseId'in it&&it.baseId===it.id){
   if(!out)out=list.slice(0,i);
   const {baseId:_baseId,...rest}=it;
   out.push(rest);
  }else if(out){
   out.push(it);
  }
 }
 return out??list;
}
function compactRanksList(list:any){
 if(!Array.isArray(list))return list;
 const out=new Array(list.length);
 for(let i=0;i<list.length;i++){
  const r=list[i];
  if(!r||typeof r!=='object'){out[i]=r;continue;}
  const {hist:_hist,...rest}=r;
  if(rest.delta===0)delete rest.delta;
  if(rest.since==null)delete rest.since;
  out[i]=rest;
 }
 return out;
}
function compactBotCommon(bot:any){
 if(!bot||typeof bot!=='object')return bot;
 const out:any={...bot};
 if(Array.isArray(out.bank))out.bank=compactItemList(out.bank);
 if(out.flow&&typeof out.flow==='object'){
  const flow:any={...out.flow};
  for(const k of ['loot','used'])if(Array.isArray(flow[k]))flow[k]=compactItemList(flow[k]);
  out.flow=flow;
 }
 if(Array.isArray(out.ranks))out.ranks=compactRanksList(out.ranks);
 if(out.equipmentObserved===true)delete out.equipmentObserved;
 for(const k of FALSE_DEFAULTS)if(out[k]===false)delete out[k];
 for(const k of EMPTY_DEFAULTS)if(Array.isArray(out[k])&&out[k].length===0)delete out[k];
 for(const k of NULL_DEFAULTS)if(out[k]===null)delete out[k];
 if(out.result===''||out.result===null)delete out.result;
 return out;
}
function slimProgressionContext(pc:any){
 if(!pc||typeof pc!=='object')return undefined;
 const out:any={};
 if(pc.target!==undefined)out.target=pc.target;
 if(Array.isArray(pc.prayers))out.prayers=pc.prayers;
 if(pc.style&&typeof pc.style==='object'){
  const cs=pc.style;
  out.style={currentStyle:cs.currentStyle,known:cs.known,...(Array.isArray(cs.styles)?{styles:cs.styles.filter((x:any)=>x&&x.index===cs.currentStyle)}:{})};
 }
 return Object.keys(out).length?out:undefined;
}
function controlScoreboard(sb:any){
 if(!sb||typeof sb!=='object')return sb;
 const g=sb.goals;
 return {
  available:sb.available,...(sb.version!==undefined?{version:sb.version}:{}),at:sb.at,
  skillLevels:sb.skillLevels,skills99:sb.skills99,
  quests:sb.quests?{live:sb.quests.live,total:sb.quests.total}:sb.quests,
  items:sb.items?{held:sb.items.held,total:sb.items.total}:sb.items,
  done:sb.done,remaining:sb.remaining,
  ...(g?{goals:{
   version:g.version,at:g.at,
   ...(g.main?{main:{rank:g.main.rank,rankAt:g.main.rankAt}}:{main:null}),
   ...(g.specialists?{specialists:{rank1s:g.specialists.rank1s}}:{}),
   ...(g.quests?{quests:{complete:g.quests.complete,total:g.quests.total}}:{}),
   ...(g.collection?{collection:{missing:g.collection.missing}}:{}),
   ...(g.army?{army:{maxed:g.army.maxed,roster:g.army.roster}}:{}),
  }}:{}),
 };
}
function usedIcons(icons:any,roots:unknown[]){
 if(!icons||typeof icons!=='object')return icons;
 const seen=new Set<string>(),walk=(v:any)=>{
  if(Array.isArray(v)){
   for(let i=0;i<v.length;i++)walk(v[i]);
  }else if(v&&typeof v==='object'){
   if(typeof v.name==='string')seen.add(v.name);
   if(typeof v.item==='string')seen.add(v.item);
   for(const k in v){
    if(!Object.prototype.hasOwnProperty.call(v,k))continue;
    const x=v[k];
    if(x&&typeof x==='object')walk(x);
   }
  }
 };
 for(let i=0;i<roots.length;i++)walk(roots[i]);
 const out:Record<string,unknown>={};
 for(const k in icons){
  if(Object.prototype.hasOwnProperty.call(icons,k)&&seen.has(k))out[k]=icons[k];
 }
 return out;
}
// Each bot row names its fleet side, so the page can show worlds. A remote row keeps the side of the snapshot it came
// from: a new cloud account can sync its snapshot before its fleet/owners.json entry arrives. Other rows use
// fleet/owners.json; an unlisted account is local.
export function withSides(state:any,owners:ReadonlyMap<string,{side:string}>){
 if(!Array.isArray(state?.bots))return state;
 return {...state,bots:state.bots.map((b:any)=>({...b,side:(b?.remote&&typeof b.side==='string'&&b.side)||(owners.get(String(b?.name??'').toLowerCase())?.side??'local')}))};
}
export const CONTROL_STRIP_BOT=['inputs','progression','guildFacts','workRevision','sessionAttemptId','coordinatorRunId','doorStates'] as const;
export function controlView(state:any,controlMeta:any){
 const {nonce:_nonce,...meta}=controlMeta??{};
 const s=trimState(state);
 const bots=Array.isArray(s?.bots)?s.bots.map((b:any)=>{
  const next=compactBotCommon(b);
  for(const k of CONTROL_STRIP_BOT)delete next[k];
  if('progressionContext'in next){
   const pc=slimProgressionContext(next.progressionContext);
   if(pc)next.progressionContext=pc;else delete next.progressionContext;
  }
  return next;
 }):s?.bots;
 const vault=s?.vault&&typeof s.vault==='object'?(()=>{const {items:_items,holders:_holders,log:_log,...rest}=s.vault;return rest;})():s?.vault;
 const scoreboard=s?.scoreboard?controlScoreboard(s.scoreboard):s?.scoreboard;
 const fleetSides=s?.fleetSides&&typeof s.fleetSides==='object'&&Array.isArray(s.fleetSides.orders)
  ?{...s.fleetSides,orders:s.fleetSides.orders.map(({id:_id,start:_start,late,...o}:any)=>late?{...o,late}:o)}:s?.fleetSides;
 const icons=usedIcons(s?.icons,[bots?.map((b:any)=>([b?.inventory,b?.bank,b?.equipment,b?.flow])),s?.lookups,s?.collection?.items,s?.economy?.supplies,s?.economy?.gearTargets,s?.race?.supplies,scoreboard?.goals?.collection?.missing,vault?.flow]);
 const control=controlMeta?{...meta,...(Array.isArray(meta.capabilities)?{capabilities:meta.capabilities.map((c:any)=>c&&Array.isArray(c.checks)?{...c,checks:c.checks.map(({id,phase,timeoutMs}:any)=>({id,phase,timeoutMs}))}:c)}:{})}:null;
 return {...s,...(bots!==undefined?{bots}:{}),...(vault!==undefined?{vault}:{}),...(scoreboard!==undefined?{scoreboard}:{}),...(fleetSides!==undefined?{fleetSides}:{}),...(icons!==undefined?{icons}:{}),control,hosted:{at:Date.now(),kind:'control'}};
}
// An account that stands still for this many ticks is idle (index.html has the same number).
export const IDLE_TICKS=10;
// The public page is open to anyone with its link, rival players included. It carries a whitelist, so a new state
// field stays private until it is added here: each bot's levels, quests, worn items and ranks, and other players.
// A bot's position (pos, live, and the tiles of the floor items near it), its pack and its goal (the goal texts, the
// goal skill and level, and the XP and time left to that level) stay with the owner, as do banks, coins and income,
// the plan and its strategy, scripts, jobs, pull requests of the private repository and this PC's resources
// (control.json).
export const PUBLIC_BOT=['name','server','side','remote','practice','reserved','at','started','fresh','inWorld','operation','hp','hpAt','combat','questPoints','ironman',
 'skills','quests','questsDone','questsStarted','questsUnknown','questsAt','equipment','equipmentObserved','ranks','ranksAt','role',
 'xpPerTick','xpPerHour','rateSkill','uptime','action','death','lastSeen','outcome','training','snapshotAt','roleInferred'] as const;
// The state's own snapshotAt is the date of the fixed hiscores file that board tops fall back to (world.ts), not the
// age of anything the page shows, so it stays out.
const PUBLIC_KEYS=['now','questList','world','worldPlayers','boards','roster','rivals','ironmanRivals','contention','lookups','farms','icons','map','pageVersion','liveTopsAt','liveTops'] as const;
// Goal texts can carry an internal task tag ("run-x [task-1a2b]") and, after a colon or in brackets, stock counts
// ("Smithing from banked ore: 1630 bronze and 571 iron", "cooked lobsters (607 short)"): the public keeps the headline.
// A run id ("run-ranged-<account>-band50") is a file name, not a goal: the public text names its kind.
const RUN_KIND:Record<string,string>={ranged:'Ranged training',ge:'Grand Exchange trade',handoff:'item hand-off',quest:'quests'};
// A Brain goal id is the job goal of a Brain chain (packages/fleet/src/fleet-sync.ts): "goal:<kind>:<key>", such as
// "goal:pk_army:<account>", "goal:supply_chain:<item id>" and "goal:quest_board:<quest key>", or
// "campaign:<account>:item:<item id>". The public text names the kind and its quest or item, never the account.
const BRAIN_KIND:Record<string,string>={pk_army:'PK army',supply_chain:'supply chain',quest_board:'quests'};
type ItemNamer=(id:number)=>string|null;
function brainGoal(g:string,itemName:ItemNamer):string|null{
 const campaign=/^campaign:[^:]*:item:(\d+)$/.exec(g);
 if(campaign){const item=itemName(Number(campaign[1]));return item?'campaign: '+item:'item campaign';}
 const goal=/^goal:([a-z_]+):(.*)$/.exec(g);
 if(!goal)return null;
 const [,kind,key]=goal as unknown as [string,string,string];
 if(kind==='supply_chain'&&/^\d+$/.test(key)){const item=itemName(Number(key));if(item)return 'supply: '+item;}
 if(kind==='quest_board'&&/^[a-z0-9_]+$/.test(key))return 'quest: '+key.replace(/_/g,' ');
 return BRAIN_KIND[kind]??kind.replace(/_/g,' ');
}
// Item names by id from the market state: its prices first, then its supply rows.
function itemNamer(s:any):ItemNamer{
 const byId=s?.economy?.itemPricesById,supplies=new Map<number,string>();
 if(Array.isArray(s?.economy?.supplies))for(const x of s.economy.supplies)if(Number.isSafeInteger(x?.id)&&typeof x?.name==='string')supplies.set(x.id,x.name);
 return id=>{const n=byId&&Object.hasOwn(byId,id)?byId[id]?.name:supplies.get(id);return typeof n==='string'&&n.trim()?n.trim():null;};
}
const publicGoal=(g:any,itemName:ItemNamer=()=>null)=>{
 if(typeof g!=='string')return g;
 const brain=brainGoal(g.trim(),itemName);
 if(brain)return brain;
 // A specialist run id names the account, then the skill: "run-nockandload-fletching-specialist-1795166115412".
 const specialist=/^run-[a-z0-9]+-([a-z]+)-specialist\b/i.exec(g.trim());
 if(specialist)return specialist[1]![0]!.toUpperCase()+specialist[1]!.slice(1).toLowerCase()+' specialist';
 const run=/^run-([a-z]+)-/.exec(g.trim());
 if(run)return RUN_KIND[run[1]!]??run[1]+' run';
 // A script file name ("magic-order.ts") reads as its words.
 if(/^[\w-]+\.ts$/.test(g.trim()))return g.trim().replace(/\.ts$/,'').replace(/[-_]+/g,' ');
 return g.replace(/\s*\[task-[^\]]*\]/g,'').split(':')[0]!.replace(/\s*\([^)]*\)/g,'').replace(/\s{2,}/g,' ').trim();
};
// The server has read what the public page shows first: the market, the board tops, and the ranks of 9 in 10 of the
// accounts that played. It starts with pricesAt 0 and sets it when a market read finishes.
export const stateWarm=(s:any)=>{
 const played=(Array.isArray(s?.bots)?s.bots:[]).filter((b:any)=>b?.at>0&&!b.practice);
 return Array.isArray(s?.rivals)&&s.rivals.length>0&&Number(s?.economy?.pricesAt)>0&&played.filter((b:any)=>b.ranksAt).length>=0.9*played.length;
};
const observedAt=(at:any,now:any):number|null=>Number.isFinite(now)&&now>0&&Number.isFinite(at)&&at>0&&at<=now?at:null;
function publicQuestPoints(value:any,now:any){
 const at=observedAt(value?.at,now);
 return value&&typeof value==='object'&&!Array.isArray(value)&&Number.isSafeInteger(value.points)&&value.points>=0&&at!==null&&(value.source==='status'||value.source==='hiscores')
  ?{points:value.points,at,source:value.source}:null;
}
function publicPrice(value:any):ItemPrice|null{
 if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.name!=='string'||!value.name.trim()
  ||typeof value.value!=='number'||!Number.isFinite(value.value)||value.value<0)return null;
 const quote=(n:any)=>Number.isSafeInteger(n)&&n>0?n:null;
 return{name:value.name,value:value.value,ask:quote(value.ask),bid:quote(value.bid)};
}
function publicPrices(economy:any,visible:any[]){
 const record=(value:any)=>value&&typeof value==='object'&&!Array.isArray(value);
 const table=(raw:any,ids:boolean):Record<string,ItemPrice>=>{
  const out:Record<string,ItemPrice>=Object.create(null);
  if(record(raw))for(const [key,row]of Object.entries(raw)){
   const value=publicPrice(row),id=Number(key);
   if(value&&(ids?Number.isSafeInteger(id)&&id>=0&&String(id)===key:key!==''&&priceName(key)===key&&priceName(value.name)===key))out[key]=value;
  }
  return out;
 };
 const source={byId:table(economy?.itemPricesById,true),byName:table(economy?.itemPricesByName,false)},prices=projectItemPrices(source,visible);
 for(const id of Object.keys(prices.byId))if(!Object.hasOwn(source.byId,id))delete prices.byId[id];
 const out:{itemPricesById?:ItemPrices['byId']|null;itemPricesByName?:ItemPrices['byName']|null}={};
 if(Object.hasOwn(economy??{},'itemPricesById'))out.itemPricesById=record(economy.itemPricesById)?prices.byId:null;
 if(Object.hasOwn(economy??{},'itemPricesByName'))out.itemPricesByName=record(economy.itemPricesByName)?prices.byName:null;
 return out;
}
function publicExamines(economy:any,visible:any[]){
 const record=(value:any)=>value&&typeof value==='object'&&!Array.isArray(value);
 const table=(raw:any,ids:boolean)=>{
  const out:Record<string,string>={};
  if(record(raw))for(const [key,value]of Object.entries(raw)){
   const id=Number(key);
   if(typeof value==='string'&&value.trim()&&(ids?Number.isSafeInteger(id)&&id>=0&&String(id)===key:key!==''&&examineName(key)===key))out[key]=value;
  }
  return out;
 };
 const source:ExamineTables={byId:table(economy?.itemExamineById,true),byName:table(economy?.itemExamineByName,false)};
 const selected=projectItemExamine(source,visible),out:any={};
 for(const field of ['itemExamineById','itemExamineByName']as const)
  if(Object.hasOwn(economy??{},field))out[field]=record(economy[field])?selected[field]:null;
 return out;
}
// The 22 boards of a run, by board id (packages/planner/src/ironman-hiscores.ts boardIdOf), in the order of the hiscores.
const RACE_BOARDS=['overall',...publicBoards.categoriesAfterOverall.filter(n=>n!==null).map(n=>n.toLowerCase()),'questpoints'];
export interface PublicRace{
 /** When the server read these numbers. The page counts the ticks since then. */
 at:number;
 /** The Overall ticks of rank 1 and of rank 2: a run that holds rank 1 is set against rank 2. */
 target:number|null;second:number|null;
 best:{account:string;times:Record<string,number|null>}|null;
 /**
  * `times` holds the finish of each closed board, and null for an open one. `forecast` is the Overall finish of a run that
  * still has it to do, with the usual miss of that number.
  */
 runs:{account:string;state:'playing'|'waiting'|'done';clock:number;times:Record<string,number|null>;forecast:{ticks:number;miss:number|null}|null}[];
}
// The race as a visitor sees it (race.js draws it). Each field is named here, so a new field of the race stays with the
// owner. Only the Overall forecast, its usual miss and so the lead over rank 1 leave this PC, never the order of the open
// boards: that order is the plan, and the forecasts of the other boards show it. So such a board says only that it is open.
// A held run and a run that is offline are both waiting.
export function publicRace(race:Race):PublicRace{
 const ticks=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?Math.round(v):null;
 const times=(of:(id:string)=>unknown)=>Object.fromEntries(RACE_BOARDS.map(id=>[id,ticks(of(id))]));
 const forecast=(r:Race['runs'][number])=>{
  const overall=r.splits.find(s=>s.id==='overall'),finish=r.state==='done'||overall?.state==='done'?null:ticks(overall?.ticks);
  return finish===null?null:{ticks:finish,miss:ticks(r.miss)};
 };
 const {best}=race;
 return{at:race.at,target:ticks(race.target?.ticks),second:ticks(race.second?.ticks),best:best?{account:best.account,times:times(id=>best.times[id])}:null,
  runs:race.runs.map(r=>({account:r.account,state:r.state==='playing'||r.state==='done'?r.state:'waiting',clock:ticks(r.clock)??0,
   times:times(id=>{const s=r.splits.find(s=>s.id===id);return s?.state==='done'?s.ticks:null;}),forecast:forecast(r)}))};
}
// `skew` is what the clock of this PC is short of the clock of the page's server, in ms (publish.ts serverSkew). The page
// takes the time from that server, and counts the clock of a run from `race.at`. Each other time stays in the clock of this
// PC, because the page judges each row against the time of the file (`hosted.at`), and its shortest limit is 20 s.
export function publicView(state:any,expectedDrops:readonly (PriceIdentity|string)[]=[],skew=0){
 const s=trimState(state);
 const pick=(o:any,keys:readonly string[])=>{
  const res:Record<string,unknown>={};
  if(o)for(let i=0;i<keys.length;i++){const k=keys[i]!;if(k in o)res[k]=o[k];}
  return res;
 };
 // Practice bots play on this PC's local test server, not the public world: their runs are the owner's testing.
 // A reserved account (a specialist or a fresh account whose route owner controls launches) plays on the public world,
 // the boards name it and the 3D view marks it as ours, so it stays in the list. The flag is an operator fact
 // (the dashboard does not launch the account), so the public file drops it.
 // An account with credentials but no status, job or skills yet (never logged in) is an empty row: it stays private.
 const empty=(b:any)=>b?.at===0&&Array.isArray(b?.skills)&&b.skills.length===0&&b?.inWorld!==true;
 const itemName=itemNamer(s);
 const bots=(s.bots??[]).filter((b:any)=>!b?.practice&&!empty(b)).map((b:any)=>{
  const copy:any=compactBotCommon(pick(b,PUBLIC_BOT));
  delete copy.reserved;
  if(Object.hasOwn(b,'hpAt')){const at=observedAt(copy.hpAt,s.now),accountAt=observedAt(copy.at,s.now);copy.hpAt=at!==null&&accountAt!==null&&at<=accountAt?at:null;}else delete copy.hpAt;
  if(Object.hasOwn(b,'questPoints'))copy.questPoints=publicQuestPoints(copy.questPoints,s.now);else delete copy.questPoints;
  if(copy.death)copy.death={at:copy.death.at,text:'died'};
  // The action is that of one tick, and a visitor reads this file for ten minutes: one still tick is not an idle account.
  if(copy.action==='idle'&&b.tickStats&&!(b.tickStats.currentStandStill>=IDLE_TICKS))delete copy.action;
  return copy;
 });
 const out:any=pick(s,PUBLIC_KEYS);
 // The owner's state has its own `race`, the plan of the main account: it does not travel.
 if(s.splits){const race=publicRace(s.splits);out.race={...race,at:race.at+skew};}
 // Retained data still needs a fault flag; the collector's exception can contain private paths and names.
 if(s.stateError)out.stateError='Fleet data could not be refreshed; showing the last snapshot.';
 out.bots=bots;
 // A finished or stopped run, by its goal: the run's counters (coins banked, items bought) are the owner's.
 const results:{at:number;name:string;ok:boolean;text:string}[]=(s.results??[]).filter((r:any)=>!r?.practice).map((r:any)=>({at:r.at,name:r.name,ok:r.ok,text:publicGoal(r.goal,itemName)??''}));
 // An ok result of an Iron Man run ends one session, not the run, and the race shows the run. A partner carries the goal of its run.
 const runGoals=new Set(results.filter(r=>r.text&&isProtectedIronmanName(r.name)).map(r=>r.text));
 out.results=results.filter(r=>!(r.ok&&(isProtectedIronmanName(r.name)||runGoals.has(r.text))));
 out.events=[];out.alerts=[];
 // Market prices are public; the fleet's income and its farmers are the owner's.
 // Item values only for what a public bot wears: packs and the bank's item list are the owner's.
 const carried=new Set<string>();
 const visiblePriceItems:(PriceIdentity|string)[]=[];
 const visibleExamineItems:(PriceIdentity|string)[]=[];
 for(let bi=0;bi<bots.length;bi++){
  const b=bots[bi];
  if(Array.isArray(b.equipment))for(let ii=0;ii<b.equipment.length;ii++){
   const it=b.equipment[ii];
   if(it?.name)carried.add(it.name);
   visiblePriceItems.push(it);
   visibleExamineItems.push(it);
  }
 }
 if(Array.isArray(s.economy?.supplies))for(let i=0;i<s.economy.supplies.length;i++)visiblePriceItems.push(s.economy.supplies[i]);
 for(let i=0;i<expectedDrops.length;i++)visiblePriceItems.push(expectedDrops[i]!);
 const prices=publicPrices(s.economy,visiblePriceItems);
 const examines=publicExamines(s.economy,visibleExamineItems);
 const itemValues:Record<string,unknown>={};
 if(s.economy?.itemValues)for(const n in s.economy.itemValues)if(Object.prototype.hasOwnProperty.call(s.economy.itemValues,n)&&carried.has(n))itemValues[n]=s.economy.itemValues[n];
 const itemExamine:Record<string,unknown>={};
 if(s.economy?.itemExamine)for(const n in s.economy.itemExamine)if(Object.prototype.hasOwnProperty.call(s.economy.itemExamine,n)&&carried.has(n))itemExamine[n]=s.economy.itemExamine[n];
 out.economy=s.economy&&typeof s.economy==='object'?{supplies:s.economy.supplies??[],pricesAt:s.economy.pricesAt??null,itemValues,itemExamine,...prices,...examines,goldPerTick:0,farmers:[],trend:[]}:null;
 // The queue's counts and agents stay; the task texts and ids are the agents' working notes, so an agent shows only how
 // many tasks it runs.
 const agents=Array.isArray(s.coordination?.agents)?s.coordination.agents.map((a:any)=>({name:a?.name,planning:a?.planning,fresh:a?.fresh,paused:a?.paused,running:Array.isArray(a?.tasks)?a.tasks.length:0})):s.coordination?.agents;
 out.coordination=s.coordination&&typeof s.coordination==='object'?{available:s.coordination.available,fresh:s.coordination.fresh,paused:s.coordination.paused,counts:s.coordination.counts,agents,tasks:[]}:null;
 // Other sides' accounts and sync times are public; their coins are bank stock.
 out.fleetSides=s.fleetSides&&Array.isArray(s.fleetSides.sides)?{sides:s.fleetSides.sides.map((side:any)=>({...side,accounts:(side.accounts??[]).map(({coins:_coins,...a}:any)=>a)}))}:null;
 // Other players are public game data (world feed, hiscores).
 // Our accounts' positions stay with the owner in every list, not only in the bot rows: the world-feed roster, the
 // board rows, the claimed spots and the lookups also place them. Fleet names: every bot row of the state (practice
 // and empty rows too) and every account of the other sides.
 const fleetNames=new Set<string>();
 for(const b of s.bots??[])if(typeof b?.name==='string')fleetNames.add(playerKey(b.name));
 if(Array.isArray(s.fleetSides?.sides))for(const side of s.fleetSides.sides)for(const a of side?.accounts??[])if(typeof a?.name==='string')fleetNames.add(playerKey(a.name));
 const isFleet=(n:any)=>typeof n==='string'&&fleetNames.has(playerKey(n));
 if(Array.isArray(out.roster))out.roster=out.roster.filter((r:any)=>!isFleet(r?.[0]));
 if(Array.isArray(out.rivals))out.rivals=out.rivals.map((b:any)=>({...b,ours:b?.ours??null,
  rows:(b.rows??[]).map((r:any)=>r?.fleet||isFleet(r?.name)?{...r,x:null,z:null}:r)}));
 if(Array.isArray(out.ironmanRivals))out.ironmanRivals=out.ironmanRivals.map((b:any)=>({...b,ours:b?.ours??null,
  rows:(b.rows??[]).map((r:any)=>r?.fleet||isFleet(r?.name)?{...r,x:null,z:null}:r)}));
 // A claim with no tile has no place on the public map or the World panel's spot list (the owner's view names it).
 // The names of our accounts at a spot place them, so the public list keeps none (the page reads `ours` as a list).
 if(Array.isArray(out.contention))out.contention=out.contention.filter((c:any)=>c&&c.x!==null&&c.z!==null).map((c:any)=>({...c,others:(c.others??[]).filter((n:any)=>!isFleet(n)),ours:[]}));
 if(out.lookups&&typeof out.lookups==='object'){
  const cleanLookups:Record<string,unknown>={};
  const lookups=out.lookups as Record<string,any>;
  for(const k in lookups){
   if(!Object.hasOwn(lookups,k))continue;
   const v=lookups[k];
   // lookupView adds `wild` (the Wilderness level of the tile) only when it is above 0, so the fleet row drops it.
   if(isFleet(k)||isFleet(v?.name)){const {wild:_wild,...rest}=v??{};cleanLookups[k]={...rest,x:null,z:null,plane:null};}
   else cleanLookups[k]=v;
  }
  out.lookups=cleanLookups;
 }
 // An icon entry names an item. The public keeps the icons of items it can see: worn items and lookups.
 if(out.icons&&typeof out.icons==='object')out.icons=usedIcons(out.icons,[out.bots.map((b:any)=>b.equipment),out.lookups]);
 out.hosted={at:Date.now(),kind:'public'};
 return out;
}

// A published file changes every cycle through its clocks alone (`hosted.at`, `now`, each row's `at`). This is the
// file with every epoch-millisecond number (2017 to 2065) set to 0: two files are the same news when this is equal.
export const HEARTBEAT_MS=10*60_000;
const clockReplacer=(_k:string,v:unknown)=>typeof v==='number'&&v>1.5e12&&v<3e12?0:v;
export function withoutClocksValue(value:unknown):string{
 return JSON.stringify(value,clockReplacer);
}
export function withoutClocksHashValue(value:unknown):string{
 return createHash('sha256').update(withoutClocksValue(value)).digest('hex');
}
export function withoutClocks(json:string):string{
 return JSON.stringify(JSON.parse(json),clockReplacer);
}
// Push when the content changed, or when the last push is older than the heartbeat (the page reads its age from `hosted.at`).
export function pushDue(next:string,last:{stable:string;at:number}|null,now:number,nextStable?:string):boolean{
 return !last||now-last.at>=HEARTBEAT_MS||(nextStable??withoutClocks(next))!==last.stable;
}
