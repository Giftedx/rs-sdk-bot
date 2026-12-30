import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {parseConfigs} from '../../knowledge/src/config';
import {gameText,messageCursor} from './game-messages';
import {objPackIds} from './obj-pack';
import {waitUntil,type TickSource} from './ticks';
import {isServiceWindowOpen} from './windows';
import {unwrapGuarded} from './worker-execution';

// Policy/form selection adapted from rs2b2t/rs2b0t@6e747f8bda494d9f75365b5533cf758d353dcc3b,
// AIOQuesterLogic.selectSustainConsumable/resolveSustainPolicy and AIOQuester.eatOnce.
// MIT notice: scripts/quest-sustain.NOTICE.txt. Values come from our pinned content, not modern OSRS.
export type FoodDefinition={heal:number;next?:number};
export type FoodItem={id:number;slot:number;count:number;optionsWithIndex?:{text:string;opIndex:number}[]};
// largest: the meal that heals most, not the first slot. Each bite holds the next swing back for 3 ticks (consume.rs2), so a long
// fight that eats a cake (4) for each salmon (9) in the pack swings half as often.
export type FoodPolicy={food:readonly number[];eatAt:number|((maxHp:number)=>number);reserved?:Readonly<Record<number,number>>;largest?:boolean|(()=>boolean)};
export type ComboFoodPolicy=FoodPolicy&{comboFood?:readonly number[];comboAt?:number|((maxHp:number)=>number)};
export type SelectedFood={item:FoodItem;opIndex:number;definition:FoodDefinition;hp:number};
export type SelectedComboFood={primary:SelectedFood;combo:SelectedFood;totalHeal:number;hp:number};

// Server-verified combo foods (consume.rs2:38-39 pass null eat_delay and null skill_delay, so they stack with
// normal food in the same tick and add 0 attack delay; consume_messages.dbrow:779/785 execute p_delay(2), which
// blocks subsequent OpHeld/OpNpc/OpLocU/OpObj packets on T..T+3 and unlocks input on tick T+4). IDs from pack/obj.pack.
export const COOKED_KARAMBWAN_ID=3144;
export const COOKED_KARAMBWANJI_ID=3151;
export const ANTIPOISON_IDS=[179,177,175,2446,185,183,181,2448] as const;
export const COMBO_FOOD_IDS:ReadonlySet<number>=new Set([COOKED_KARAMBWAN_ID,COOKED_KARAMBWANJI_ID]);
export const isComboFood=(id:number):boolean=>COMBO_FOOD_IDS.has(id);

// Rev 289 OpHeld p_delay unlock offsets (World.ts:502,525,888, PlayerOps.ts:377-379, OpHeldHandler.ts:55,68):
// p_delay(d) sets delayedUntil = T + 1 + d; processPlayers clears player.delayed on tick T + 1 + d after
// processClientsIn ran, so the first accepted OpHeld/OpNpc/OpLocU/OpObj tick is T + d + 2.
export const BONE_BURY_INPUT_DELAY=2; // bury_bone.rs2:10 -> p_delay(0) -> unlock T+2
export const POTION_INPUT_DELAY=3; // consume_effects.rs2:125 -> p_delay(1) -> unlock T+3
export const KARAMBWAN_INPUT_DELAY=4; // consume_effects.rs2:167 -> p_delay(2) -> unlock T+4

export function opHeldInputDelayTicks(itemId:number,kind?:'food'|'potion'|'bury'):number{
 if(kind==='bury')return BONE_BURY_INPUT_DELAY;
 if(kind==='potion')return POTION_INPUT_DELAY;
 if(isComboFood(itemId))return KARAMBWAN_INPUT_DELAY;
 return 0;
}

let consumeDelays:ReadonlyMap<number,number>|undefined;
// Server-verified p_delay(n) unlock offsets (n + 2 ticks) from consume_messages.dbrow (consume_effects.rs2:125,167).
export function consumeInputDelayMap():ReadonlyMap<number,number>{
 if(consumeDelays)return consumeDelays;
 const out=new Map<number,number>();
 for(const id of COMBO_FOOD_IDS)out.set(id,KARAMBWAN_INPUT_DELAY);
 for(const id of ANTIPOISON_IDS)out.set(id,POTION_INPUT_DELAY);
 try{
  const ids=objPackIds();
  const raw=readFileSync(resolve(contentDir(),'scripts/player/configs/consumption/consume_messages.dbrow'),'utf8');
  let items:string[]=[];
  let delay:number|undefined;
  const flush=()=>{
   if(delay!==undefined&&delay>=0){
    const ticks=delay+2;
    for(const name of items){
     const id=ids.get(name);
     if(id!==undefined)out.set(id,Math.max(out.get(id)??0,ticks));
    }
   }
   items=[];delay=undefined;
  };
  for(const line of raw.split(/\r?\n/)){
   const s=line.trim();
   if(!s||s.startsWith('//'))continue;
   if(s.startsWith('[')){flush();continue;}
   const cm=/^data=consumable,([^\s,]+)/.exec(s);
   if(cm){items.push(cm[1]!);continue;}
   const dm=/^data=message_delay,(\d+)/.exec(s);
   if(dm)delay=Number(dm[1]);
  }
  flush();
 }catch{}
 consumeDelays=out;
 return out;
}

// Returns the OpHeld p_delay unlock offset in ticks for a useInventoryItem action (0 when the action does not p_delay).
export function opHeldActionInputDelay(
 action:{type?:string;slot?:unknown;optionIndex?:unknown}|null|undefined,
 state:{inventory?:readonly {id:number;slot:number;optionsWithIndex?:readonly {text:string;opIndex:number}[]}[]}|null|undefined,
):number{
 if(!action||action.type!=='useInventoryItem'||typeof action.slot!=='number')return 0;
 const item=state?.inventory?.find(i=>i.slot===action.slot);
 if(!item)return 0;
 const op=typeof action.optionIndex==='number'?action.optionIndex:1;
 const optText=item.optionsWithIndex?.find(o=>o.opIndex===op)?.text;
 if(optText&&/^bury$/i.test(optText))return BONE_BURY_INPUT_DELAY;
 if(op===1&&(!optText||/^(?:eat|drink)$/i.test(optText)))return consumeInputDelayMap().get(item.id)??0;
 return 0;
}

// Dragon dagger special attack (pvm_dragon_dagger.rs2:4,9 & pvp_dragon_dagger.rs2:5,11) plays anim(puncture=1062),
// drains 250 special energy, and runs p_delay(0), rejecting OpNpc/action inputs on the single next input tick.
export const PUNCTURE_ANIM_ID = 1062;
const PUNCTURE_WEAPON_IDS: ReadonlySet<number> = new Set([1215, 1231, 5698]);

type OpHeldDelayState={
 delayedUntilInputTick:number;
 lastSpecEnergy?:number;
 lastSpecTick?:number;
 pending?:{dueTick:number;action:{type:string;[k:string]:unknown};cancel:()=>void};
 // The tick in which the last scheduled post-delay action went to the server.
 sentAt?:number;
};
const opHeldDelayStates=new WeakMap<object,OpHeldDelayState>();

function delayStateKey(s:object):object{
 return unwrapGuarded(s);
}

function getOrCreateDelayState(s:object):OpHeldDelayState{
 const key=delayStateKey(s);
 let st=opHeldDelayStates.get(key);
 if(!st){
  st={delayedUntilInputTick:-Infinity};
  opHeldDelayStates.set(key,st);
 }
 return st;
}

export function getDelayedUntilInputTick(s:object):number{
 return opHeldDelayStates.get(delayStateKey(s))?.delayedUntilInputTick??-Infinity;
}

type SpecObservableSession = object & {
 tick?: () => number;
 sdk?: {
  getState?: () => {
   specialEnergy?: number;
   player?: { animId?: number } | null;
   equipment?: readonly { slot?: number; id?: number }[];
  } | null | undefined;
  getEquipment?: () => readonly { slot?: number; id?: number }[];
 };
};

export function observeSpecialAttackInputDelay(s: SpecObservableSession, now?: number): number {
 const t = now ?? (typeof s.tick === 'function' ? s.tick() : undefined);
 if (t === undefined) return getDelayedUntilInputTick(s);
 const state = s.sdk?.getState?.();
 const energy = typeof state?.specialEnergy === 'number' ? state.specialEnergy : undefined;
 if (energy === undefined) return getDelayedUntilInputTick(s);
 const st = getOrCreateDelayState(s);
 if (st.lastSpecTick !== undefined && t <= st.lastSpecTick) return st.delayedUntilInputTick;
 const equip = state?.equipment ?? s.sdk?.getEquipment?.();
 const weaponId = equip?.find((e) => e?.slot === 3)?.id;
 const dropped = st.lastSpecEnergy !== undefined && energy < st.lastSpecEnergy;
 const consecutive = st.lastSpecTick !== undefined && t === st.lastSpecTick + 1;
 const punctureAnim = state?.player?.animId === PUNCTURE_ANIM_ID;
 if (dropped && weaponId !== undefined && PUNCTURE_WEAPON_IDS.has(weaponId) && (consecutive || punctureAnim)) {
  recordOpHeldInputDelay(s, t, 1);
 }
 st.lastSpecEnergy = energy;
 st.lastSpecTick = t;
 return st.delayedUntilInputTick;
}

/** More than the longest delay of an item or a special attack (opHeldActionInputDelay) with the carry of its tick. */
const MAX_INPUT_DELAY_TICKS=10;
export function isInputDelayed(s:SpecObservableSession,now?:number):boolean{
 const t=now??(typeof s.tick==='function'?s.tick():undefined);
 if(t===undefined)return false;
 observeSpecialAttackInputDelay(s,t);
 const left=getDelayedUntilInputTick(s)-t;
 // No item holds the player this long, so the record is wrong. It must not hold back the inputs of the session.
 if(left>MAX_INPUT_DELAY_TICKS){getOrCreateDelayState(s).delayedUntilInputTick=-Infinity;return false;}
 return left>0;
}

export function recordOpHeldInputDelay(s:object,now:number,delayTicks:number):number{
 if(!Number.isFinite(delayTicks)||delayTicks<=0)return getDelayedUntilInputTick(s);
 const st=getOrCreateDelayState(s);
 const unlock=now+delayTicks;
 if(unlock>st.delayedUntilInputTick)st.delayedUntilInputTick=unlock;
 return st.delayedUntilInputTick;
}

// True when a scheduled post-delay action (usually an OpNpc re-attack) goes out in tick `now` or went out in it.
// A second target input in that tick (OpObj, OpNpc) overwrites player.target, so the server keeps only one of them.
export function postDelayActionInTick(s:object,now:number):boolean{
 const st=opHeldDelayStates.get(delayStateKey(s));
 if(!st)return false;
 if(st.sentAt===now)return true;
 return !!st.pending&&Math.max(st.pending.dueTick,st.delayedUntilInputTick)<=now;
}

// True while a scheduled post-delay action waits for its tick.
export function postDelayActionPending(s:object):boolean{
 return !!opHeldDelayStates.get(delayStateKey(s))?.pending;
}

export function clearPendingPostDelayAction(s:object):void{
 const st=opHeldDelayStates.get(delayStateKey(s));
 if(st?.pending){
  const p=st.pending;
  st.pending=undefined;
  p.cancel();
 }
}

// Schedules a one-shot action (typically OpNpc reAttack) on the exact unlock tick after a p_delay item or
// target-overwriting OpObj pickup, so it is never silently dropped in the same tick. Re-evaluates `canDispatch`
// every tick and cancels immediately when the combat encounter ends or a retreat begins.
export function schedulePostDelayAction(
 s:{tick?:()=>number;onTick?:(cb:()=>void)=>()=>void;direct(action:any):Promise<any>;ended?:Promise<any>;sdk?:{getState?:()=>any}},
 unlockTick:number,
 action:{type:string;[k:string]:unknown},
 canDispatch?:()=>boolean,
):boolean{
 if(typeof s.tick!=='function'||typeof s.onTick!=='function')return false;
 const st=getOrCreateDelayState(s);
 clearPendingPostDelayAction(s);
 const targetTick=Math.max(unlockTick,st.delayedUntilInputTick);
 let active=true;
 let off:()=>void=()=>{};
 const cancel=()=>{
  if(!active)return;
  active=false;
  off();
  if(st.pending?.cancel===cancel)st.pending=undefined;
 };
 off=s.onTick(()=>{
  if(!active)return;
  if(canDispatch&&!canDispatch()){
   cancel();
   return;
  }
  const now=s.tick!();
  const effectiveDue=Math.max(targetTick,st.delayedUntilInputTick);
  if(now<effectiveDue)return;
  if(s.sdk?.getState?.()?.player?.isDead){
   cancel();
   return;
  }
  cancel();
  st.sentAt=now;
  void s.direct({...action}).catch(()=>undefined);
 });
 st.pending={dueTick:targetTick,action:{...action},cancel};
 void s.ended?.then(cancel);
 return true;
}

// A quest or worker with no eat level of its own eats at 60% of its maximum, at most 40.
export const defaultEatAt=(maxHp:number)=>Math.min(40,Math.max(10,Math.floor(maxHp*0.6)));

let definitions:Map<number,FoodDefinition>|undefined;
const chainCache=new Map<string,ReadonlySet<number>>();
const contentDir=()=>resolve(import.meta.dir,'../../../vendor/rs-sdk/server/content');

// Item id of a content debug name (pack/obj.pack), e.g. 'shark' 385.
export function objIdByDebugName(name:string):number|undefined{
 return objPackIds().get(name);
}

// The ids of a food from this stage to its last bite: a cake is cake, partial cake, cake slice.
export function foodStages(id:number):number[]{
 const defs=questFoodDefinitions(),out:number[]=[];
 for(let c:number|undefined=id;c!==undefined&&defs.has(c)&&!out.includes(c);c=defs.get(c)!.next)out.push(c);
 return out;
}
// Hitpoints a food heals over all its bites from this stage on; undefined when the content has no such food.
export function foodTotalHeal(id:number):number|undefined{
 const defs=questFoodDefinitions();
 return defs.has(id)?foodStages(id).reduce((n,s)=>n+defs.get(s)!.heal,0):undefined;
}
// The cow farm's food: trout and the two cakes of the Ardougne bakery, each with its later stages.
export const COW_FOOD_ROOTS=['trout','cake','chocolate_cake'] as const;
export const cowFoodIds=():number[]=>COW_FOOD_ROOTS.flatMap(n=>foodStages(objIdByDebugName(n)!));

// Food that no eater may take. The cooked rabbit heals 5 and is the item of the lazy guard in Regicide: an eater takes the
// first fitting food in slot order, and without the rabbit the guard keeps the catapult shut (quest_regicide.rs2:500-503).
// The equa leaves heal 1 and season the chompy: the Hitpoints floor ate them beside 9 fish, and the walk to a shop for new
// ones took 200 ticks (hosted run 52320048778 seeds 8 and 9). The toad's legs are for the Agility potion of Tai Bwo Wannai Trio.
const QUEST_ITEM_FOOD:ReadonlySet<string>=new Set(['cooked_rabbit','equa_leaves','toads_legs']);

export function questFoodDefinitions():ReadonlyMap<number,FoodDefinition>{
 if(definitions)return definitions;
 const content=contentDir();
 const ids=objPackIds();
 const foods=new Map<number,FoodDefinition>();
 const file='scripts/player/configs/consumption/consume_normal.dbrow';
 for(const block of parseConfigs(readFileSync(resolve(content,file),'utf8'),file)){
  const data=block.props.data??[],heal=data.find(v=>/^stat_heal,hitpoints,\d+,0$/.test(v));
  if(!heal||Number(heal.split(',')[2])<=0)continue;
  for(const row of data.filter(v=>v.startsWith('consumable,'))){const name=row.slice('consumable,'.length),id=QUEST_ITEM_FOOD.has(name)?undefined:ids.get(name);if(id!==undefined)foods.set(id,{heal:Number(heal.split(',')[2])});}
 }
 for(const file of ['pies/pies.obj','cakes/cakes.obj','pizza/pizza.obj']){
  const path='scripts/skill_cooking/configs/cooking_inv/configs/'+file;
  for(const b of parseConfigs(readFileSync(resolve(content,path),'utf8'),path)){
   const id=ids.get(b.name),food=id===undefined?undefined:foods.get(id);
   const next=b.props.param?.find(v=>v.startsWith('next_obj_stage,'))?.split(',')[1];
   if(food&&next&&ids.has(next))food.next=ids.get(next);
  }
 }
 definitions=foods;return foods;
}

/** Build the quest food list: preferred IDs first with remaining edible foods as fallback unless strictFood or empty. */
export function resolveQuestFood(food?:readonly number[],strictFood=false):number[]{
 const all=[...questFoodDefinitions().keys()];
 if(food===undefined)return all;
 if(strictFood||food.length===0)return [...food];
 const preferred=new Set(food);
 return [...food,...all.filter(id=>!preferred.has(id))];
}

/** The foods of `food` that free their slot with one bite. A bite of a cake, a pie or a pizza leaves the next piece or the dish in the slot. */
export function oneBiteFood(food:readonly number[]):number[]{
 const defs=questFoodDefinitions();
 return food.filter(id=>defs.get(id)?.next===undefined);
}

// Cached multi-bite stage expansion (e.g. cake 1891 -> 1893 -> 1895) so per-tick sustain checks do zero graph traversals.
export function expandFoodStages(foodIds:readonly number[]):ReadonlySet<number>{
 const key=foodIds.join(',');
 const hit=chainCache.get(key);
 if(hit)return hit;
 const defs=questFoodDefinitions(),allowed=new Set<number>();
 for(const id of foodIds){
  let current:number|undefined=id;
  while(current!==undefined&&!allowed.has(current)&&defs.has(current)){
   allowed.add(current);
   current=defs.get(current)?.next;
  }
 }
 chainCache.set(key,allowed);
 return allowed;
}

let allEdibleFoodIds:ReadonlySet<number>|undefined;
export function allFoodIds():ReadonlySet<number>{
 return allEdibleFoodIds??=new Set(questFoodDefinitions().keys());
}

// Total effective HP healing available in an inventory/bank item list, accounting for multi-stage foods and reservations.
export function totalAvailableHeal(items:readonly {id:number;count:number}[],foodIds:readonly number[],reserved:Readonly<Record<number,number>>={}):number{
 const defs=questFoodDefinitions(),allowed=expandFoodStages(foodIds);
 const stageHeal=(id:number):number=>{
  let total=0,cur:number|undefined=id;const seen=new Set<number>();
  while(cur!==undefined&&!seen.has(cur)&&defs.has(cur)){
   seen.add(cur);
   total+=defs.get(cur)!.heal;
   cur=defs.get(cur)?.next;
  }
  return total;
 };
 const counts=new Map<number,number>();
 for(const i of items)if(allowed.has(i.id)&&i.count>0)counts.set(i.id,(counts.get(i.id)??0)+i.count);
 let hp=0;
 for(const [id,count] of counts){
  const usable=Math.max(0,count-Math.max(0,reserved[id]??0));
  if(usable>0)hp+=usable*stageHeal(id);
 }
 return hp;
}

const EAT_OR_DRINK_RE=/^(eat|drink)$/i;
function findHitpointsSkill(state:any):{hp:number;max:number}|null{
 const skills=state?.skills;
 if(!Array.isArray(skills))return null;
 for(let i=0;i<skills.length;i++){
  const s=skills[i];
  if(s?.name==='Hitpoints'){
   const hp=s.level,max=s.baseLevel;
   return Number.isFinite(hp)&&Number.isFinite(max)&&hp>0&&max>0?{hp,max}:null;
  }
 }
 return null;
}

export function selectQuestFood(state:any,policy:FoodPolicy):SelectedFood|null{
 const vitals=findHitpointsSkill(state);
 if(!vitals)return null;
 const {hp,max}=vitals;
 if(hp>=max||hp>(typeof policy.eatAt==='function'?policy.eatAt(max):policy.eatAt))return null;
 const defs=questFoodDefinitions(),allowed=expandFoodStages(policy.food);
 const inventory:FoodItem[]=state?.inventory??[];
 if(!inventory.length)return null;
 const reserved=policy.reserved;
 let counts:Map<number,number>|undefined;
 if(reserved){
  counts=new Map<number,number>();
  for(const i of inventory)counts.set(i.id,(counts.get(i.id)??0)+i.count);
 }
 let fallback:SelectedFood|null=null,best:SelectedFood|null=null;
 const need=max-hp,largest=typeof policy.largest==='function'?policy.largest():policy.largest===true;
 for(let k=0;k<inventory.length;k++){
  const item=inventory[k]!;
  if(!allowed.has(item.id)||!Number.isSafeInteger(item.slot))continue;
  if(reserved){
   const reserve=reserved[item.id]??0;
   if(!Number.isSafeInteger(reserve)||reserve<0||(counts!.get(item.id)??0)<=reserve)continue;
  }
  const op=item.optionsWithIndex?.find(o=>EAT_OR_DRINK_RE.test(o.text));
  if(!op||!Number.isSafeInteger(op.opIndex))continue;
  const definition=defs.get(item.id)!;
  if(definition.heal<=need){
   const choice={item,opIndex:op.opIndex,definition,hp};
   if(!largest)return choice;
   if(!best||definition.heal>best.definition.heal)best=choice;
  }
  fallback??={item,opIndex:op.opIndex,definition,hp};
 }
 return best??fallback;
}

// Selects a primary food + combo food (e.g. shark 385 + cooked karambwan 3144) for same-tick combo eating.
export function selectComboFood(state:any,policy:ComboFoodPolicy):SelectedComboFood|null{
 const vitals=findHitpointsSkill(state);
 if(!vitals)return null;
 const {hp,max}=vitals;
 const comboLimit=policy.comboAt!==undefined?(typeof policy.comboAt==='function'?policy.comboAt(max):policy.comboAt):(typeof policy.eatAt==='function'?policy.eatAt(max):policy.eatAt);
 if(hp>=max||hp>comboLimit)return null;
 const comboIds=policy.comboFood??[COOKED_KARAMBWAN_ID];
 if(!comboIds.length)return null;
 const comboSet=new Set(comboIds.filter(isComboFood));
 if(!comboSet.size)return null;
 const primaryFoodIds=policy.food.filter(id=>!comboSet.has(id));
 const primary=primaryFoodIds.length?selectQuestFood(state,{...policy,food:primaryFoodIds,eatAt:comboLimit}):null;
 if(!primary)return null;
 const defs=questFoodDefinitions();
 const inventory:FoodItem[]=state?.inventory??[];
 const reserved=policy.reserved;
 let counts:Map<number,number>|undefined;
 if(reserved){
  counts=new Map<number,number>();
  for(const i of inventory)counts.set(i.id,(counts.get(i.id)??0)+i.count);
 }
 let combo:SelectedFood|null=null;
 const needAfterPrimary=Math.max(0,max-hp-primary.definition.heal);
 for(let k=0;k<inventory.length;k++){
  const item=inventory[k]!;
  if(item.slot===primary.item.slot||!comboSet.has(item.id)||!Number.isSafeInteger(item.slot))continue;
  if(reserved){
   const reserve=reserved[item.id]??0;
   if(!Number.isSafeInteger(reserve)||reserve<0||(counts!.get(item.id)??0)<=reserve)continue;
  }
  const op=item.optionsWithIndex?.find(o=>EAT_OR_DRINK_RE.test(o.text));
  if(!op||!Number.isSafeInteger(op.opIndex))continue;
  const definition=defs.get(item.id);
  if(!definition)continue;
  const candidate:SelectedFood={item,opIndex:op.opIndex,definition,hp};
  if(definition.heal<=needAfterPrimary){combo=candidate;break;}
  combo??=candidate;
 }
 if(!combo)return null;
 return {primary,combo,totalHeal:primary.definition.heal+combo.definition.heal,hp};
}

// Dispatches primary food + karambwan in a single tick with zero sleeps. Karambwan executes p_delay(2)
// (consume_effects.rs2:167), so any trailing OpNpc/OpPlayer attack is never co-dispatched on tick T (it would
// be silently dropped while player.delayed is true) and is instead scheduled for the exact unlock tick T+4.
// Normal fish/cakes execute 0 p_delay, so single normal food still co-dispatches attack on tick T.
export async function comboEat(
 s:{direct(action:any):Promise<{success?:boolean;message?:string}>;tick?:()=>number;onTick?:(cb:()=>void)=>()=>void;ended?:Promise<any>;sdk?:{getState?:()=>any}},
 state:any,
 policy:ComboFoodPolicy,
 attack?:{type:string;[k:string]:unknown},
 canReAttack?:()=>boolean,
):Promise<{dispatched:boolean;combo:boolean;items:number[];totalHeal:number}>{
 const now=typeof s.tick==='function'?s.tick():undefined;
 if(now!==undefined&&isInputDelayed(s,now))return {dispatched:false,combo:false,items:[],totalHeal:0};
 const pair=selectComboFood(state,policy);
 if(pair){
  const actions:any[]=[
   {type:'useInventoryItem',slot:pair.primary.item.slot,optionIndex:pair.primary.opIndex,reason:'SDK'},
   {type:'useInventoryItem',slot:pair.combo.item.slot,optionIndex:pair.combo.opIndex,reason:'SDK'},
  ];
  const delayTicks=opHeldInputDelayTicks(pair.combo.item.id,'food');
  if(now!==undefined&&delayTicks>0){
   const unlockTick=recordOpHeldInputDelay(s,now,delayTicks);
   if(attack)schedulePostDelayAction(s,unlockTick,attack,canReAttack);
  }
  await Promise.all(actions.map(a=>s.direct(a)));
  return {dispatched:true,combo:true,items:[pair.primary.item.id,pair.combo.item.id],totalHeal:pair.totalHeal};
 }
 const single=selectQuestFood(state,policy);
 if(!single)return {dispatched:false,combo:false,items:[],totalHeal:0};
 const delayTicks=opHeldInputDelayTicks(single.item.id,'food');
 if(delayTicks>0){
  if(now!==undefined){
   const unlockTick=recordOpHeldInputDelay(s,now,delayTicks);
   if(attack)schedulePostDelayAction(s,unlockTick,attack,canReAttack);
  }
  await s.direct({type:'useInventoryItem',slot:single.item.slot,optionIndex:single.opIndex,reason:'SDK'});
  return {dispatched:true,combo:false,items:[single.item.id],totalHeal:single.definition.heal};
 }
 const actions:any[]=[
  {type:'useInventoryItem',slot:single.item.slot,optionIndex:single.opIndex,reason:'SDK'},
  ...(attack?[{...attack}]:[]),
 ];
 await Promise.all(actions.map(a=>s.direct(a)));
 return {dispatched:true,combo:false,items:[single.item.id],totalHeal:single.definition.heal};
}

// The eat guard of a session (eat-guard.ts) registers its hold here, by the session's SDK object. An eater with
// timing or checks of its own holds the guard from its start to its stop: a quest sustain, whose debit check accepts
// no second eater, and the PK fight loop (scripts/pk.ts). `ateAt` is the tick of the guard's last eat: the food delay
// of that eat ends 3 ticks later.
// `restore` ends every hold at once (restoreSessionEater): a session that leaves its quest stages gets its guard back.
type EaterHold=()=>{ateAt:number;release():void};
const sessionEaters=new WeakMap<object,EaterHold>();
const sessionEaterRestores=new WeakMap<object,()=>void>();
export const registerSessionEater=(sdk:object,hold:EaterHold,restore?:()=>void):void=>{sessionEaters.set(unwrapGuarded(sdk),hold);if(restore)sessionEaterRestores.set(unwrapGuarded(sdk),restore);};
/** Ends every hold of the session's eat guard. False when the session has no guard that can do so. */
export const canRestoreSessionEater=(sdk:object):boolean=>sessionEaterRestores.has(unwrapGuarded(sdk));
export const restoreSessionEater=(sdk:object):boolean=>{const restore=sessionEaterRestores.get(unwrapGuarded(sdk));restore?.();return !!restore;};
export const holdSessionEater=(sdk:object):{ateAt:number;release():void}=>sessionEaters.get(unwrapGuarded(sdk))?.()??{ateAt:-Infinity,release(){}};

export type QuestInputLock = (state: { player?: { level: number; worldX: number; worldZ: number } | null; gameMessages?: readonly { type: number; text: string; tick: number }[] }, tick: number) => boolean;
// The longest hold of a click after a landing is 21 ticks (knowledge/landing-holds.json, landing-hold.ts).
const HELD_CLICK_TICKS=30;
// The client refuses a meal when the slot is empty at the time of the send: another eater of the session (hp-floor.ts) can
// take the same slot while the client holds the click. The next tick reads the slot again. After this many refusals in a
// row the eater fails at half the eat level or below, and above it sends one click each 3 ticks.
const REFUSED_IN_A_ROW=3;
// The poison outlives the quest that gave it: the next sustain of the session takes it over. The poison of a spider, the
// longest, falls by one point each 30 ticks from 27.
const POISON_MAX_TICKS=27*30;
const poisonedAt=new WeakMap<object,number>();
export const sessionPoisoned=(sdk:object,tick:number):boolean=>{const at=poisonedAt.get(unwrapGuarded(sdk));return at!==undefined&&tick-at<POISON_MAX_TICKS;};
/** A poison hitsplat (hp-floor.ts): the poison of an earlier login gives no message. */
export const noteSessionPoison=(sdk:object,tick:number):void=>{poisonedAt.set(unwrapGuarded(sdk),tick);};
export function startQuestSustain(s:TickSource&{direct(action:any):Promise<{success:boolean;message?:string}>},options:Omit<ComboFoodPolicy,'reserved'>&{reserved?:Readonly<Record<number,number>>|(()=>Readonly<Record<number,number>>);timeoutTicks?:number;dropRetries?:number;inputLocked?:QuestInputLock;curePoison?:boolean;onConsumed?:(effect:{id:number;hpBefore:number;hpAfter:number})=>void}){
 // `dropRetries`: how many times in a row an eat with no effect at all (the food count and the next item unchanged) is
 // sent again before the eater fails. The game drops an eat sent while the player is delayed or a window is open
 // (Underground Pass: a failed trap disarm hits inside its delay). Default 0: the first eat with no effect fails.
 const timeout=options.timeoutTicks??6,dropRetries=options.dropRetries??0,curePoison=options.curePoison!==false;let dropped=0,refused=0;
 if(!Number.isSafeInteger(timeout)||timeout<1)throw Error('invalid quest sustain deadline');
 const held=holdSessionEater(s.sdk);
 // An eat of the guard in the last ticks still holds the food delay: the first eat here waits for it.
 let stopped=false,draining=false,failure:string|null=null,off=()=>{},lastSent=held.ateAt,prevHp:number|undefined,damagedAt=-Infinity;
 const initMsgs=(s.sdk.getState() as any)?.gameMessages;
 const poisonCursor=messageCursor(Array.isArray(initMsgs)?initMsgs:[]);
 // The game says "You have been poisoned!" only at onset (poison.rs2), so the poison stays pending until a cure
 // message or a dose debit of the last drink shows the cure; a drink with no effect is sent again.
 let poisoned=sessionPoisoned(s.sdk,s.tick()),lastCureTick=-Infinity,cure:{id:number;before:number}|undefined;
 const setPoisoned=(on:boolean)=>{poisoned=on;if(on)poisonedAt.set(unwrapGuarded(s.sdk),s.tick());else poisonedAt.delete(unwrapGuarded(s.sdk));};
 const ac=new AbortController();
 const initial=s.sdk.getState()?.player,lifeId=initial?.lifeId,respawns=initial?.respawnCount??0;
 const count=(st:any,id:number)=>{
  const inv=st?.inventory;
  if(!Array.isArray(inv))return 0;
  let total=0;
  for(let i=0;i<inv.length;i++)if(inv[i].id===id)total+=inv[i].count;
  return total;
 };
 type PendingEntry={selected:SelectedFood;before:number;nextBefore:number;accepted:boolean};
 type Pending={entries:PendingEntry[];at:number;setsDelay:boolean};
 let pending:Pending|undefined;
 const stop=()=>{stopped=true;off();held.release();};
 const fail=(why:string)=>{failure='quest sustain: '+why;ac.abort(failure);stop();};
 const refuse=(p:Pending,e:PendingEntry,why:string)=>{
  p.entries.splice(p.entries.indexOf(e),1);
  if(p.entries.length)return;
  if(pending===p)pending=undefined;
  const hp=findHitpointsSkill(s.sdk.getState());
  const level=hp?(typeof options.eatAt==='function'?options.eatAt(hp.max):options.eatAt):Infinity;
  if(++refused>=REFUSED_IN_A_ROW&&(!hp||hp.hp<=level/2)){fail('consume refused: '+why);return;}
  lastSent=refused<REFUSED_IN_A_ROW?-Infinity:s.tick();
 };
 off=s.onTick(()=>{
  if(stopped)return;
  const state=s.sdk.getState();
  const player=state?.player;
  if(player&&(player.isDead||(player.respawnCount??0)>respawns||(lifeId!==undefined&&player.lifeId!==lifeId))){fail('account life changed');return;}
  const vitals=findHitpointsSkill(state);
  const curHp=vitals?.hp;
  if(curHp!==undefined){
   if(prevHp!==undefined&&curHp<prevHp)damagedAt=s.tick();
   prevHp=curHp;
  }
  if(pending){
   const p=pending;
   let allDone=true,anyChange=false,transformFail=false;
   for(let i=0;i<p.entries.length;i++){
    const e=p.entries[i]!;
    const debit=e.before-count(state,e.selected.item.id),next=e.selected.definition.next;
    const transformed=next===undefined||count(state,next)===e.nextBefore+1;
    // A withdrawal of the same food in these ticks hides the debit. It proves no eat, so the click counts as lost.
    if(debit>0||(next!==undefined&&count(state,next)!==e.nextBefore))anyChange=true;
    if(!(e.accepted&&debit===1&&transformed)){
     allDone=false;
     if(next!==undefined&&!transformed)transformFail=true;
    }
   }
   if(allDone){
    pending=undefined;dropped=0;refused=0;
    const hpAfter=findHitpointsSkill(state)?.hp;
    for(const e of p.entries)options.onConsumed?.({id:e.selected.item.id,hpBefore:e.selected.hp,hpAfter:hpAfter??e.selected.hp});
    // Avoid wasting a dead tick when a lagged normal eat or zero-delay combo eat already cleared the delay window.
    if(draining||(p.setsDelay&&s.tick()-lastSent<3))return;
   }else{
    // A held click has no answer yet. Its deadline starts when the client sends it.
    if(s.tick()-p.at>=(p.entries.every(e=>e.accepted)?timeout:HELD_CLICK_TICKS)){
     if(p.entries.every(e=>e.accepted)&&!anyChange&&dropped<dropRetries){dropped++;pending=undefined;return;}
     fail(transformFail?'food transform unobserved':'food debit unobserved');
    }
    return;
   }
  }
  if(draining)return;
  if(curePoison){
   if(!poisoned&&sessionPoisoned(s.sdk,s.tick()))poisoned=true;
   if(cure&&count(state,cure.id)<cure.before){setPoisoned(false);cure=undefined;}
   const msgs=(state as any)?.gameMessages;
   if(Array.isArray(msgs)){
    for(const m of gameText(poisonCursor.next(msgs))){
     const txt=String(m.text??'');
     if(/you have been poisoned/i.test(txt))setPoisoned(true);
     else if(/cured|antipoison/i.test(txt)){setPoisoned(false);cure=undefined;}
    }
   }
  }
  if(isServiceWindowOpen(state)&&s.tick()-damagedAt>10){
   const combat=player?.combat;
   if(!combat?.inCombat)return;
   // The client keeps inCombat set while the hit bar is visible, even without a target.
   // An ordinary meal closes the bank between a food withdrawal and the next Withdraw-X.
   // Keep urgent eats (the eat guard's half threshold) and uncertain or recent combat.
   const last=combat.lastDamageTick;
   if(vitals&&combat.targetType==='none'&&combat.targetIndex===-1&&Number.isSafeInteger(last)&&last>=0&&s.tick()-last>10){
    const level=typeof options.eatAt==='function'?options.eatAt(vitals.max):options.eatAt;
    if(vitals.hp>Math.floor(level/2))return;
   }
  }
  const reserved=typeof options.reserved==='function'?options.reserved():options.reserved;
  // A window takes no click on the pack, and a lost drink would hold the next one for 10 ticks.
  if(curePoison&&poisoned&&!pending&&!isServiceWindowOpen(state)&&s.tick()-lastCureTick>=10){
   const inv:FoodItem[]=state?.inventory??[];
   let anti:FoodItem|undefined;
   for(const id of ANTIPOISON_IDS){
    const wantMin=(reserved?.[id]??0)+1;
    const total=count(state,id);
    if(total>=wantMin){anti=inv.find(i=>i.id===id);if(anti)break;}
   }
   if(anti){
    lastCureTick=s.tick();cure={id:anti.id,before:count(state,anti.id)};
    const op=anti.optionsWithIndex?.find(o=>/drink/i.test(o.text))?.opIndex??1;
    recordOpHeldInputDelay(s,lastCureTick,POTION_INPUT_DELAY);
    try{void s.direct({type:'useInventoryItem',slot:anti.slot,optionIndex:op,reason:'SDK antipoison'}).catch(()=>{});}catch{}
   }
  }
  // Keep checking life and any outstanding debit. A scripted input lock
  // rejects new food clicks regardless of HP, so preserve retries until release.
  if(state && options.inputLocked?.(state,s.tick()))return;
  const policy:ComboFoodPolicy={...options,reserved};
  const delayReady=s.tick()-lastSent>=3;
  let picks:SelectedFood[]=[];
  let setsDelay=false;
  if(delayReady&&options.comboFood?.length){
   const combo=selectComboFood(state,policy);
   if(combo){picks=[combo.primary,combo.combo];setsDelay=true;}
  }
  if(!picks.length){
   const choice=delayReady
    ? selectQuestFood(state,policy)
    : (options.comboFood?.length?selectQuestFood(state,{...policy,food:options.comboFood.filter(isComboFood),eatAt:policy.comboAt??policy.eatAt}):null);
   if(!choice)return;
   picks=[choice];
   setsDelay=!isComboFood(choice.item.id);
  }
  const entries:PendingEntry[]=picks.map(choice=>{
   const selected={...choice,item:{...choice.item}};
   return {selected,before:count(state,selected.item.id),nextBefore:selected.definition.next===undefined?0:count(state,selected.definition.next),accepted:false};
  });
  const p:Pending={entries,at:s.tick(),setsDelay};
  pending=p;
  if(setsDelay)lastSent=s.tick();
  for(const e of entries){
   try{void s.direct({type:'useInventoryItem',slot:e.selected.item.slot,optionIndex:e.selected.opIndex,reason:'SDK'}).then(reply=>{
    if(stopped)return;
    if(reply.success!==true){refuse(p,e,reply.message??'unknown');return;}
    // The client answers in the tick in which it sends the click. The server counts the food delay from there.
    e.accepted=true;p.at=s.tick();
    if(p.setsDelay)lastSent=s.tick();
   }).catch(error=>{if(!stopped)fail('consume failed: '+String(error));});}catch(error){fail('consume failed: '+String(error));}
  }
 });
 void s.ended?.then(stop);
 const settle=async()=>{
  draining=true;
  if(pending&&!stopped){await waitUntil(s,()=>!pending||!!failure,{timeoutTicks:HELD_CLICK_TICKS+timeout+1});if(pending&&!failure)fail('final consume effect unobserved');}
  stop();
 };
 return {stop,settle,failure:()=>failure,aborted:ac.signal};
}
