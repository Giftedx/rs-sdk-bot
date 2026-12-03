import{bankTravelTolerance,depositBatchFast,hasFastBankDirect,validateBankRouteJob,fittingBankBatch,planBankTripSchedule,withdrawBatchFast,type Tile,type FishingProtection,type BankProfile,type BankRouteJob}from'../packages/core/src/bank-trip';
export{bankTravelTolerance,validateBankRouteJob,fittingBankBatch,type Tile,type FishingProtection,type BankProfile,type BankRouteJob};
import{readFileSync,existsSync}from'node:fs';
import{resolve}from'node:path';
import type{Session}from'../packages/core/src/inprocess';
import type{sessionWalker}from'../packages/core/src/walk';
import{objPackIdSet}from'../packages/workers/src/bank-artisan/catalog';
import{cookingRecipes,type Heat}from'../packages/workers/src/bank-artisan/cooking';
import{jewelleryRecipes}from'../packages/workers/src/bank-artisan/crafting';
import{inventoryRecipes,tanningRecipes,type TanKind}from'../packages/workers/src/bank-artisan/crafting-production';
import{itemMagicRecipe}from'../packages/workers/src/bank-artisan/magic';
import{FISH_PROFILES,type FishMethod}from'../packages/workers/src/gather/fishing';
import{miningProfiles}from'../packages/workers/src/gather/mining';
import{stallRecipes}from'../packages/workers/src/gather/thieving';
import{potionCareRecipe,type createPotionCareSession}from'./microbot-potion-care';

// Harvest targets are minimum useful output; manufacturing batches remain exact unless a Cooking base level is required.
export type BankJob={family:'jewellery'|'cooking'|'tanning'|'glass'|'magic'|'inventory'|'wine'|'bones'|'mining'|'fishing'|'stalls';recipe:string;target:number;batch:number;cap:number;returnTicks:number;members:boolean;reserve?:number;bank?:Tile;site?:Tile;heat?:Heat;alchemyTarget?:string;tool?:number;xpRate?:number;targetLevel?:number;fishingProtection?:FishingProtection};
const AK={x:3269,z:3167,level:0},FURNACE={x:3275,z:3186,level:0};
export function validateBankJob(j:BankJob){
 validateBankRouteJob(j);if(j.fishingProtection){if(shiloFishingJob(j))throw Error('Shilo fishing owns its crossing protection');for(const id of[2434,139,141,143,...j.fishingProtection.antifire?[2452,2454,2456,2458]:[]])potionCareRecipe(id);}
 if(!['jewellery','cooking','tanning','glass','magic','inventory','wine','bones','mining','fishing','stalls'].includes(j.family))throw Error('invalid finite bank job');
 if(j.family==='jewellery'&&!jewelleryRecipes().some(r=>r.name===j.recipe))throw Error('unknown jewellery recipe');
 if(j.family==='cooking'&&!cookingRecipes().recipes.some(r=>r.name===j.recipe))throw Error('unknown cooking recipe');
 if(j.family==='tanning'&&!Object.hasOwn(tanningRecipes,j.recipe))throw Error('unknown tanning recipe');
 if(j.family==='inventory'&&!inventoryRecipes().some(r=>r.name===j.recipe))throw Error('unknown inventory recipe');
 if(j.family==='magic')itemMagicRecipe(j.recipe,j.alchemyTarget);
 if(j.family==='mining'&&!miningProfiles().some(p=>p.name===j.recipe&&!p.essence))throw Error('unknown depleting mining profile; continuous essence uses gather-essence.ts');
 if(j.family==='fishing'&&!Object.hasOwn(FISH_PROFILES,j.recipe))throw Error('unknown fishing profile; shark uses gather-fish.ts');
 if(j.family==='stalls'&&!stallRecipes().some(r=>r.name===j.recipe))throw Error('unknown stall recipe');
 if(j.tool!==undefined&&(!Number.isSafeInteger(j.tool)||!objPackIdSet().has(j.tool)))throw Error('invalid native tool');
 if(['mining','stalls'].includes(j.family)&&(!j.bank||!j.site))throw Error('mining/stall job needs exact bank and site tiles');
}
async function profile(s:Session,j:BankJob):Promise<BankProfile>{
 const [{waitUntil,waitTicks},{componentId}]=await Promise.all([import('../packages/core/src/ticks'),import('../packages/core/src/logout')]);
 const state=()=>s.sdk.getState(),base={bank:j.bank??AK,site:j.site??AK};
 const pairs=(r:{inputs:{id:number;units:number}[]})=>Object.fromEntries(r.inputs.map(i=>[i.id,i.units]));
 const checked=(r:{ok:boolean;detail?:string;failure?:string})=>{if(!r.ok)throw Error(r.detail??r.failure??'staged worker failed');};
 if(j.family==='jewellery'){
  const {runJewellery}=await import('../packages/workers/src/bank-artisan/crafting');
  const r=jewelleryRecipes().find(r=>r.name===j.recipe);if(!r)throw Error('unknown jewellery recipe');
  return{...base,site:j.site??FURNACE,inputs:pairs(r),tools:r.tools,outputs:[r.product],run:async(n,cap,stop)=>{
   const start=s.tick();await runJewellery({state,tick:()=>s.tick(),stop,close:async()=>{const st=state();if(st?.dialog?.isOpen||st?.interface?.isOpen||st?.modalOpen)await s.sdk.sendCloseModal();},open:async slot=>{const f=state()?.nearbyLocs.find(l=>/^furnace$/i.test(l.name)&&l.distance<=3&&l.reachable!==false);if(!f)throw Error('furnace site unobserved');if(!(await s.sdk.sendUseItemOnLoc(slot,f.x,f.z,f.id)).success)return false;return waitUntil(s,()=>stop()||!!state()?.interface?.isOpen||!!state()?.dialog?.isOpen,{timeoutTicks:Math.min(8,Math.max(1,cap-(s.tick()-start)))});},choose:async menu=>{if(menu.option!==undefined)return(await s.sdk.sendClickComponentWithOption(componentId(menu.component),menu.option,menu.slot)).success;if(!(await s.sdk.sendClickComponent(componentId(menu.component))).success)return false;if(/:makex_[abc]$/.test(menu.component)&&menu.count!==undefined){const c=s.client as {isChatBackInputOpen?:()=>boolean}|undefined;if(typeof c?.isChatBackInputOpen==='function')await waitUntil(s,()=>stop()||Boolean(c.isChatBackInputOpen?.()),{timeoutTicks:4});if(stop())return false;return(await s.sdk.sendCountDialog(menu.count)).success;}return true;},wait:(test,ticks)=>waitUntil(s,test,{timeoutTicks:ticks}),step:()=>Promise.resolve()},r,{maximum:n,cap,members:j.members});}};
 }
 if(j.family==='cooking'){
  const {nativeHeatSources,runCookingBatch}=await import('../packages/workers/src/bank-artisan/cooking');
  const r=cookingRecipes().recipes.find(r=>r.name===j.recipe);if(!r)throw Error('unknown cooking recipe');const heat=j.heat??'range';
  return{bank:j.bank??{x:2811,z:3441,level:0},site:j.site??{x:2816,z:3443,level:0},inputs:{[r.raw]:1},tools:[],outputs:[...r.products,...r.burnt===undefined?[]:[r.burnt],...r.additional===undefined?[]:[r.additional]],capacityOutputs:{[r.products[0]!]:1,...r.additional===undefined?{}:{[r.additional]:1}},run:async(n,cap,stop)=>{
   await runCookingBatch({state,tick:()=>s.tick(),stop,close:async()=>{const st=state();if(st?.dialog?.isOpen||st?.interface?.isOpen||st?.modalOpen)await s.sdk.sendCloseModal();},heat:async(slot,kind,row)=>{const before=state()!,l=before.nearbyLocs.find(l=>nativeHeatSources().get(l.id)===kind&&l.distance<=2&&l.reachable!==false);if(!l)throw Error('heat site unobserved');if(!(await s.sdk.sendUseItemOnLoc(slot,l.x,l.z,l.id)).success)return false;if(row.karambwanChoice){await waitUntil(s,()=>stop()||!!state()?.dialog?.isOpen||!state()?.inventory.some(i=>i.id===row.raw),{timeoutTicks:6});if(state()?.dialog?.isOpen)return(await s.sdk.sendClickComponent(componentId(`multiobj2:objtext${row.karambwanChoice}`))).success;}return true;},wait:(test,ticks)=>waitUntil(s,test,{timeoutTicks:ticks}),step:()=>Promise.resolve()},r,{maximum:n,cap,heat});}};
 }
 if(j.family==='tanning'){
  if(!Object.hasOwn(tanningRecipes,j.recipe))throw Error('unknown tanning recipe');const kind=j.recipe as TanKind,r=tanningRecipes[kind];
  const {tanInventory}=await import('../packages/workers/src/bank-artisan/crafting-production');
  return{...base,site:j.site??{x:3276,z:3192,level:0},inputs:{[r.input]:1,995:r.cost},tools:[],outputs:[r.output],run:async(n,cap,stop)=>checked(await tanInventory(s,kind,n,cap,stop))};
 }
 if(j.family==='glass'){const {furnaceGlassRecipe,runFurnaceGlass}=await import('../packages/workers/src/bank-artisan/crafting');return{...base,site:j.site??FURNACE,inputs:pairs(furnaceGlassRecipe),tools:[],outputs:[1775,1925],run:async(n,cap,stop)=>checked(await runFurnaceGlass(s,n,cap,stop))};}
 if(j.family==='magic'){
  const {itemSpellCosts,runItemMagic}=await import('../packages/workers/src/bank-artisan/magic');
  const r=itemMagicRecipe(j.recipe,j.alchemyTarget);return{...base,inputs:itemSpellCosts(r,s.sdk.getEquipment(),j.members),tools:[],outputs:[r.product],run:async(n,cap,stop)=>checked(await runItemMagic(s,r,{count:n,cap,members:j.members,stop}))};
 }
 if(j.family==='mining'){
  const {incidentalMiningGems,runAtSiteMining}=await import('../packages/workers/src/gather/mining');
  const r=miningProfiles().find(p=>p.name===j.recipe)!;return{...base,inputs:{},tools:[j.tool??1265],outputs:[...new Set([...r.products,...incidentalMiningGems])],capacityOutputs:{[r.products[0]!]:2},run:async(n,cap,stop)=>{const result=await runAtSiteMining({state,tick:()=>s.tick(),stop,mine:async l=>(await s.sdk.sendInteractLoc(l.x,l.z,l.id,1)).success,wait:(test,ticks)=>waitUntil(s,test,{timeoutTicks:ticks}),step:()=>waitTicks(s,1),clearModal:async()=>{await s.sdk.sendCloseModal();}},r,{maximum:n,cap,idleTicks:Math.min(300,cap)});return result.made;}};
 }
 if(j.family==='fishing'){
  const [{FISH_KNIFE_RESET,bigNetReceipt,bigNetSnapshot,createFishingDriver,fishingCapacityOutputs,fishingOutputs,runStagedFishing,searchNativeCatherbyFishing},{hasKnifeAndLogs}]=await Promise.all([import('../packages/workers/src/gather/fishing'),import('../packages/workers/src/gather/knife-reset')]);
  const method=j.recipe as FishMethod,r=FISH_PROFILES[method];return{bank:j.bank??(method==='lava'?{x:2945,z:3369,level:0}:{x:2811,z:3441,level:0}),site:j.site??(method==='lava'?{x:2889,z:9765,level:0}:{x:2840,z:3432,level:0}),inputs:r.bait?{[r.bait]:method==='karambwan'?3:1}:{},tools:[r.tool],outputs:[...fishingOutputs(method),...method==='karambwan'?[3159]:[]],capacityOutputs:fishingCapacityOutputs(method),run:async(n,cap,stop)=>{const before=new Map(r.products.map(id=>[id,s.sdk.getInventory().filter(i=>i.id===id).reduce((a,i)=>a+i.count,0)])),initialXp=s.sdk.getSkillXp('Fishing')??0;const useKnife=method!=='bigNet'&&process.env.FISH_KNIFE!=='0'&&!!FISH_KNIFE_RESET[method]&&typeof s.direct==='function'&&hasKnifeAndLogs(s.sdk.getInventory());const knife=useKnife?{make1:componentId('skill_multi3:make1_a'),drop:false}:undefined;const driver={...createFishingDriver(s,stop),search:(pass:number,guard:()=>boolean)=>searchNativeCatherbyFishing(s,method,pass,()=>stop()||guard())};const result=await runStagedFishing(driver,{method,amount:n,cap,maxAttempts:Math.max(10,n*3),progressTicks:Math.min(300,cap),xpRate:j.xpRate??25,knife});const tail=method==='bigNet'?bigNetSnapshot(state()!):undefined,at=state()!.player!,tick=s.tick();await s.sdk.sendWalk(at.worldX,at.worldZ);await waitTicks(s,1);if(tail){const receipt=()=>bigNetReceipt(tail,bigNetSnapshot(state()!),result.rawXp??0,initialXp,Math.max(1,Math.ceil((s.tick()-tick)/5)),j.xpRate??25);let effect=receipt();if(effect.kind==='pending'){await waitUntil(s,()=>stop()||receipt().kind!=='pending',{timeoutTicks:3});effect=receipt();}if(stop()||effect.kind==='invalid'||effect.kind==='pending')throw Error('big-net cancellation whole-pack/XP effect unobserved');}return r.products.reduce((a,id)=>a+s.sdk.getInventory().filter(i=>i.id===id).reduce((n,i)=>n+i.count,0)-(before.get(id)??0),0);}};
 }
 if(j.family==='stalls'){
  const {stealStall}=await import('../packages/workers/src/gather/thieving');
  const r=stallRecipes().find(r=>r.name===j.recipe)!;return{...base,inputs:{},tools:[],outputs:r.loot,capacityOutputs:{[r.loot[0]!]:1},run:async(n,cap,stop)=>{const result=await stealStall(s,j.recipe,n,cap,stop);checked(result);return result.made;}};
 }
 // These workers already own their exact bank refill and output receipts.
 if(j.family==='inventory'){
  const {runInventoryBank}=await import('../packages/workers/src/bank-artisan/crafting-production');
  const r=inventoryRecipes().find(r=>r.name===j.recipe);if(!r)throw Error('unknown inventory recipe');if(j.target%(r.productUnits??1))throw Error('target must be a native output multiple');
  return{...base,inputs:pairs(r),tools:[...r.tools,...r.optionalInputs??[]],outputs:[r.product,...r.lossProduct===undefined?[]:[r.lossProduct],...(r.byproducts??[]).map(i=>i.id)],run:async(n,cap,stop)=>checked(await runInventoryBank(s,r,{maximum:n,cap,maxAttempts:Math.max(n,5*n),reserve:j.reserve,members:j.members,stop}))};
 }
 if(j.family==='wine'){const {runMixedWine}=await import('../packages/workers/src/bank-artisan/cooking');return{...base,inputs:{1987:1,1937:1},tools:[],outputs:[1993,1991,1995],run:async(n,cap,stop)=>checked(await runMixedWine(s,n,cap,stop,j.reserve,{allowAllBad:j.targetLevel!==undefined}))};}
 const {runBonesBank}=await import('../packages/workers/src/bank-artisan/magic');
 return{...base,inputs:{526:1,557:2,555:2,561:1},tools:[],outputs:[1963],run:async(n,cap,stop)=>checked(await runBonesBank(s,{maximum:n,cap,members:j.members,reserve:j.reserve,stop}))};
}

export async function runBankJob(s:Session,j:BankJob,requestStop:()=>boolean=()=>false){
 validateBankJob(j);if(j.fishingProtection){const protectedTrip=await fishingProtectionSession(s,j,requestStop),lava=j.family==='fishing'&&j.recipe==='lava'?await lavaFishingSession(protectedTrip.session,j,protectedTrip.stop):undefined,p=await profile(lava?.session??protectedTrip.session,j);protectedTrip.attach(p);lava?.attach(p);const result=await runBankProfile(lava?.session??protectedTrip.session,j,p,protectedTrip.stop);return protectedTrip.finish(result);}
 if(j.family==='fishing'&&j.recipe==='lava'){const lava=await lavaFishingSession(s,j,requestStop),p=await profile(lava.session,j);lava.attach(p);return runBankProfile(lava.session,j,p,requestStop);}
 if(shiloFishingJob(j)){const scoped=await shiloFishingSession(s,j,requestStop);const p=await profile(scoped.session,j);scoped.attach(p);return runBankProfile(scoped.session,j,p,requestStop);}return runBankProfile(s,j,await profile(s,j),requestStop);
}
export async function fishingProtectionSession(raw:Session,j:BankJob,requestStop:()=>boolean=()=>false){
 validateBankJob(j);if(!j.fishingProtection)throw Error('declared fishing protection required');const [{BotActions},{waitTicks,waitUntil},{createPotionCareSession},{actionSessionOwner},{productionStopRequested},{fishSpotIds}]=await Promise.all([import('../vendor/rs-sdk/sdk/actions'),import('../packages/core/src/ticks'),import('./microbot-potion-care'),import('./microbot-a-actions'),import('./microbot-c-lifetime'),import('../packages/workers/src/gather/fishing')]);const policy=j.fishingProtection,owner=actionSessionOwner(raw),direct=raw.direct,name=raw.name,initial=raw.sdk.getState(),hp=raw.sdk.getSkill('Hitpoints'),prayers=initial?.prayers,start=raw.tick(),bank=j.bank??(j.recipe==='lava'?{x:2945,z:3369,level:0}:{x:2809,z:3441,level:0}),initialPrayer=prayers?.activePrayers?.[14],initialPoints=prayers?.prayerPoints,hp0=hp?.level,prayerBase=raw.sdk.getSkill('Prayer')?.baseLevel;
 if(!initial?.player||initial.player.level!==bank.level||Math.max(Math.abs(initial.player.worldX-bank.x),Math.abs(initial.player.worldZ-bank.z))>3||!owner.own()||(raw.client as {membersAccount?:number}).membersAccount!==1||!j.members||!hp||!Number.isSafeInteger(hp.level)||hp.level!==hp.baseLevel||hp.level<1||hp.level>99||!Number.isSafeInteger(prayerBase)||prayerBase!<43||prayerBase!>99||typeof initialPrayer!=='boolean'||prayers?.activePrayers?.length!==15||prayers.activePrayers.some((on,i)=>on&&i!==14)||!Number.isSafeInteger(initialPoints)||initialPoints!<10||initial?.autoRetaliateEnabled!==false)throw Error('fishing protection needs original full-health member, Prayer43/points, known single prayer and retaliation off');
 if(policy.antifire&&!raw.sdk.getEquipment().some(i=>i.id===1540&&i.slot===5))throw Error('Lava requires worn native anti-dragon shield');
 const {chompyProtection,combatPrayerLoss}=await import('../packages/workers/src/combat'),base=prayerBase!,recipe=potionCareRecipe(2434),effect=recipe.effects[0]!,gain=Math.floor(effect.constant+base*effect.percent/100),below=Math.max(1,Math.min(40,base-gain)),fixed=Array.from({length:15},(_,i)=>i===14),returnReserve=combatPrayerLoss(fixed,j.returnTicks)+2;
 let returning=false,retiring=false,started=false,polling=false,parked=false,activeFishing=false,lastAntifireInput=-10000,careAt=0,pendingPoll:Promise<void>|undefined,care:ReturnType<typeof createPotionCareSession>|undefined;const windows:ReturnType<typeof createPotionCareSession>[]=[];
 const state=()=>raw.sdk.getState(),atBank=()=>{const p=state()?.player;return!!p&&p.level===bank.level&&Math.max(Math.abs(p.worldX-bank.x),Math.abs(p.worldZ-bank.z))<=3;},doses=()=>windows.reduce((n,c)=>n+c.doses,0),blocked=()=>parked||windows.some(c=>c.blocked)||protection.uncertain;
 const alive=()=>{const age=raw.sdk.getStateAge();return (!policy.antifire||raw.sdk.getEquipment().some(i=>i.id===1540&&i.slot===5))&&owner.own()&&raw.direct===direct&&raw.name===name&&Number.isFinite(age)&&age>=0&&age<=5000&&(raw.sdk.getSkill('Hitpoints')?.level??0)===hp0&&raw.tick()-start<j.cap-10;};
 const externalStop=()=>productionStopRequested(raw.name,requestStop,existsSync,process.env.STOP_FILE??'.practice/stop-microbot-bank-jobs');
 const antifireIds=[2452,2454,2456,2458],antifireReserve=policy.antifire?Math.ceil(j.returnTicks/588)+1:0,antifireFunded=()=>!policy.antifire||(policy.maximumDoses-doses()>=antifireReserve&&raw.sdk.getInventory().filter(i=>antifireIds.includes(i.id)).reduce((n,i)=>n+potionCareRecipe(i.id).doses*i.count,0)>=antifireReserve);
 const available=()=>{const held=raw.sdk.getInventory().reduce((n,i)=>{if(![2434,139,141,143].includes(i.id))return n;return n+potionCareRecipe(i.id).doses*i.count;},0);return(state()?.prayers.prayerPoints??0)+Math.min(held,Math.max(0,policy.maximumDoses-doses()-antifireReserve))*gain;};
 const stop=()=>{if(externalStop()||raw.tick()-start>=j.cap-j.returnTicks){retiring=true;returning=true;}if(started&&!atBank()&&state()?.prayers.activePrayers[14]!==true){parked=true;retiring=true;returning=true;}if(started&&!returning&&!atBank()&&(available()<returnReserve||!antifireFunded())){retiring=true;returning=true;}return!alive()||blocked()||retiring;};
 const guard=(production=false)=>{if(!alive()||blocked())throw Error('protected fishing original owner/life/HP or uncertain input');if(started&&!atBank()&&state()?.prayers.activePrayers[14]!==true){parked=true;throw Error('protected fishing prayer lost');}if(production&&stop())throw Error('protected fishing stopped before production');};
 const fishIds=new Set(fishSpotIds(j.recipe as FishMethod)),production=(action:any)=>{if(action?.type==='bankWithdraw')return true;if(action?.type==='interactNpc')return fishIds.has(state()?.nearbyNpcs.find(n=>n.index===action.npcIndex)?.id??-1);if(action?.type==='useItemOnItem'){const ids=[action.sourceSlot,action.targetSlot].map(slot=>raw.sdk.getInventory().find(i=>i.slot===slot)?.id);return ids.includes(3157)&&ids.includes(3150);}return false;};
 const sdk=new Proxy(raw.sdk,{get(t,k,r){const value=Reflect.get(t,k,r);return typeof value==='function'?function(...args:unknown[]){if(!String(k).startsWith('send'))return value.apply(r,args);if(k==='send'){guard(production((args[0]as any)?.action));if(polling)throw Error('fishing care settlement pending before SDK wire');return value.apply(r,args);}return(async()=>{guard();const action=k==='sendAction'?args[0]:k==='send'?(args[0]as any)?.action:k==='sendInteractNpc'?{type:'interactNpc',npcIndex:args[0]}:k==='sendUseItemOnItem'?{type:'useItemOnItem',sourceSlot:args[0],targetSlot:args[1]}:k==='sendBankWithdraw'?{type:'bankWithdraw'}:undefined;guard(production(action));if(k==='sendWalk'||production(action)&&k!=='sendBankWithdraw')await poll();else if(pendingPoll)await pendingPoll;guard(production(action));return value.apply(r,args);})();}:value;}}),session=Object.create(raw)as Session;Object.defineProperties(session,{sdk:{value:sdk},bot:{value:new BotActions(sdk)},direct:{value:async(a:Parameters<Session['direct']>[0])=>{guard(production(a));if(['walkTo','walk'].includes(a.type)||production(a))await poll();else if(pendingPoll)await pendingPoll;guard(production(a));return direct.call(raw,a);}}});

 const careSession=Object.create(session)as Session;Object.defineProperty(careSession,'direct',{value:(a:Parameters<Session['direct']>[0])=>{guard();const item=raw.sdk.getInventory().find(i=>i.slot===(a as any).slot);if(a.type!=='useInventoryItem'||!item||![2434,139,141,143,...policy.antifire?antifireIds:[]].includes(item.id))throw Error('fishing care internal input unavailable');if(policy.antifire&&antifireIds.includes(item.id))lastAntifireInput=raw.tick();return direct.call(raw,a);}});
 const protection=chompyProtection(session,()=>alive()&&!parked);
 const renew=()=>{if(blocked()||polling)throw Error('fishing care outcome unresolved');const remaining=policy.maximumDoses-doses();care=remaining>0?createPotionCareSession(careSession,{policies:[{id:2434,below},...policy.antifire?[{id:2452,prevent:true}]:[]],maximumDoses:remaining,maximumVials:0,cap:1000},()=>alive(),()=>!alive()||parked,undefined,(skill,elapsed)=>skill==='Prayer'?combatPrayerLoss(state()?.prayers.activePrayers??fixed,elapsed):Math.ceil((elapsed+1)/100)):undefined;if(care)windows.push(care);careAt=raw.tick();};
 const poll=():Promise<void>=>{if(pendingPoll)return pendingPoll;const task=(async()=>{guard();if(!started||state()?.bank.isOpen||activeFishing)return;if(externalStop()){retiring=true;returning=true;}if(care&&raw.tick()-careAt>=988)renew();polling=true;try{const before=doses();await care?.poll();if(doses()>before)console.log('FISHING_PROTECTION_DOSE '+JSON.stringify(windows.flatMap(c=>c.receipts).slice(before)));if((state()?.prayers.prayerPoints??0)<10){parked=true;throw Error('fishing declared prayer budget exhausted');}}finally{polling=false;}})();pendingPoll=task;return task.finally(()=>{if(pendingPoll===task)pendingPoll=undefined;});};

 return{session,stop,attach:(p:BankProfile)=>{p.inputs[2434]=policy.potionsPerUnit;if(policy.antifire)p.inputs[2452]=1;p.outputs=[...new Set([...p.outputs,2434,139,141,143,229,...policy.antifire?antifireIds:[]])];p.capacityOutputs={...p.capacityOutputs,2434:policy.potionsPerUnit};if(policy.antifire)p.capacityOutputs[2452]=1;const prepare=p.prepare,run=p.run,defer=p.deferBankRecovery;p.prepare=async halt=>{returning=false;if(halt()||stop())throw Error('protected fishing stopped before route');if(available()<returnReserve||!antifireFunded())throw Error('owned fishing prayer return reserve short');await prepare?.(halt);renew();await protection.set(true);started=true;await poll();};p.run=async(n,cap,halt)=>{try{guard(true);await poll();if(policy.antifire){cap=Math.min(cap,lastAntifireInput+588-raw.tick()-12,Math.max(0,5*((state()?.prayers.prayerPoints??0)-21)));if(cap<1){retiring=true;throw Error('Lava observed protection window requires owned return');}activeFishing=true;}return await run(n,cap,()=>halt()||stop());}finally{if(activeFishing){try{guard();const p=state()?.player;if(p)await session.sdk.sendWalk(p.worldX,p.worldZ);await waitTicks(session,3);guard();}catch(e){parked=true;throw e;}finally{activeFishing=false;}}returning=true;}};p.deferBankRecovery=()=>{returning=true;return blocked()||!alive()||!!defer?.();};},finish:async<T extends{ok:boolean;atBank:boolean;failure:string}>(result:T)=>{let restored=!started&&state()?.prayers.activePrayers[14]===initialPrayer,cleanup='';if(result.atBank&&atBank()&&alive()&&!blocked()){try{await protection.set(initialPrayer!);restored=state()?.prayers.activePrayers[14]===initialPrayer;}catch(error){cleanup=String(error);}}return{...result,ok:result.ok&&restored&&!blocked()&&!cleanup,prayerRestored:restored,prayerStateUncertain:protection.uncertain||windows.some(c=>c.blocked),prayerParked:parked,prayerPointsBefore:initialPoints,prayerPointsAfter:state()?.prayers.prayerPoints,returnPrayerReserve:returnReserve,maximumDoses:policy.maximumDoses,doses:doses(),potionReceipts:windows.flatMap(c=>c.receipts),cleanup:cleanup||'-'};}};
}

const lavaGateTurns=new Map<string,Promise<void>>();
export async function lavaGateTurn<T>(s:Session,check:()=>void,run:()=>Promise<T>):Promise<T>{
 const {waitTicks,waitUntil}=await import('../packages/core/src/ticks');
 const key=s.lifecycle?.server??`${s.sdk.config.host}:${s.sdk.config.port}`,previous=lavaGateTurns.get(key);let release!:()=>void;const held=new Promise<void>(r=>{release=r;}),tail=(previous??Promise.resolve()).then(()=>held);lavaGateTurns.set(key,tail);
 try{if(previous){let ready=false;void previous.then(()=>{ready=true;});if(!await waitUntil(s,()=>{check();return ready;},{timeoutTicks:40}))throw Error('Lava shared gate wait budget');}check();await waitTicks(s,4);check();const result=await run();await waitTicks(s,4);check();return result;}
 finally{release();if(lavaGateTurns.get(key)===tail)lavaGateTurns.delete(key);}
}
export async function lavaFishingSession(raw:Session,j:BankJob,requestStop:()=>boolean=()=>false,walker?:typeof sessionWalker){
 const [{BotActions},{waitTicks,waitUntil},{sessionWalker:defaultWalker,walkPath},{pickFishSpot},{actionSessionOwner},{productionStopRequested}]=await Promise.all([import('../vendor/rs-sdk/sdk/actions'),import('../packages/core/src/ticks'),import('../packages/core/src/walk'),import('../packages/workers/src/gather/fishing'),import('./microbot-a-actions'),import('./microbot-c-lifetime')]);const walkDriver=walker??defaultWalker;const owner=actionSessionOwner(raw),start=raw.tick(),initialHp=raw.sdk.getSkill('Hitpoints')?.level;let returning=false,underground=false,west=false,pending=false,parked=false;
 if(j.family!=='fishing'||j.recipe!=='lava'||!j.members||(raw.client as {membersAccount?:number}).membersAccount!==1||!owner.own()||j.fishingProtection?.antifire!==true||!raw.sdk.getEquipment().some(i=>i.id===1540&&i.slot===5)||!initialHp||raw.sdk.getSkill('Hitpoints')?.baseLevel!==initialHp||raw.sdk.getState()?.autoRetaliateEnabled!==false)throw Error('Lava transit needs original full-health member and retaliation off');
 const check=(settling=false)=>{if(!owner.own()||raw.sdk.getSkill('Hitpoints')?.level!==initialHp||raw.tick()-start>=j.cap-20||parked||!settling&&!returning&&productionStopRequested(raw.name,requestStop))throw Error('Lava original owner/life/HP/route budget');};
 const sdk=new Proxy(raw.sdk,{get(t,k,r){const v=Reflect.get(t,k,r);return typeof v==='function'?function(...a:unknown[]){if(String(k).startsWith('send'))check();return v.apply(r,a);}:v;}}),session=Object.create(raw)as Session;Object.defineProperties(session,{sdk:{value:sdk},bot:{value:new BotActions(sdk)},direct:{value:(a:Parameters<Session['direct']>[0])=>{check();return raw.direct(a);}}});
 const position=()=>raw.sdk.getState()?.player,near=(x:number,z:number)=>{const p=position();return!!p&&p.level===0&&Math.max(Math.abs(p.worldX-x),Math.abs(p.worldZ-z))<=1;};
 const walk=async(x:number,z:number,tol=1)=>{check();const r=await walkPath(await walkDriver(session),[{x,z,tol}],{maxTicks:Math.min(500,Math.max(1,j.cap-20-(raw.tick()-start))),stop:()=>{try{check();return false;}catch{return true;}}});check();if(!r.ok||!position()||position()!.level!==0||Math.max(Math.abs(position()!.worldX-x),Math.abs(position()!.worldZ-z))>tol)throw Error('Lava observed route '+(!r.ok?r.detail:'arrival missing'));};
 const interactOnce=async(id:number,x:number,z:number,arrived:()=>boolean,key?:number)=>{check();if(pending)throw Error('Lava transition unresolved');const loc=raw.sdk.getState()?.nearbyLocs.find(l=>l.id===id&&l.x===x&&l.z===z),op=loc?.optionsWithIndex[0],item=key===undefined?undefined:raw.sdk.getInventory().find(i=>i.id===key);if(!loc||!op||key!==undefined&&!item)throw Error('Lava observed native transition/tool absent '+id);pending=true;try{try{if(item)await session.sdk.sendUseItemOnLoc(item.slot,x,z,id);else await session.sdk.sendInteractLoc(x,z,id,op.opIndex);}catch{/* One attempted transition is reconciled from its public landing, never resent. */}if(!await waitUntil(raw,()=>{check(true);return arrived();},{timeoutTicks:20})||!arrived())throw Error('Lava native transition unobserved '+id);check(true);pending=false;if(id===1759)underground=true;if(id===1755)underground=false;if(id===2623)west=!returning;}catch(e){parked=true;throw e;}check();};
 const interact=(...args:Parameters<typeof interactOnce>)=>args[0]===2623?lavaGateTurn(raw,()=>check(),()=>interactOnce(...args)):interactOnce(...args);
 const recover=async()=>{returning=true;check();if(pending)throw Error('Lava unknown transition parks return');if(!underground)return;if(west){await walk(2895,9792);await walk(2904,9803);await walk(2923,9803);await interact(2623,2924,9803,()=>near(2924,9803)&&position()!.worldX===2924,1590);await waitTicks(session,3);}await walk(2910,9830);await walk(2889,9831);await walk(2886,9817);await walk(2884,9797);await interact(1755,2884,9797,()=>near(2884,3397));};
 return{session,attach:(p:BankProfile)=>{p.tools=[...new Set([...p.tools,1590])];const prepare=p.prepare,run=p.run,defer=p.deferBankRecovery;p.prepare=async stop=>{returning=false;try{await prepare?.(stop);check();if(stop())throw Error('Lava stopped before entry');const{blueDungeonEntry}=await import('../packages/workers/src/combat');await blueDungeonEntry({walk,interact,position,settle:()=>waitTicks(session,3)});await walk(p.site.x,p.site.z,bankTravelTolerance('fishing',true));const st=raw.sdk.getState(),spot=st&&pickFishSpot(st,'lava',4),at=position();if(!spot||!at||Math.max(Math.abs(spot.x-p.site.x),Math.abs(spot.z-p.site.z))>2)throw Error('Lava observed adjacent native fishing shore absent');
 if(Math.max(Math.abs(spot.x-at.worldX),Math.abs(spot.z-at.worldZ))>1){const d=await walkDriver(session),from=d.pos();if(!from)throw Error('Lava shore position unavailable');const goals=[[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]].flatMap(([dx,dz])=>{const to={x:spot.x+dx!,z:spot.z+dz!};if(Math.max(Math.abs(to.x-p.site.x),Math.abs(to.z-p.site.z))>3)return[];const path=d.plan(0,from,to),end=path.at(-1)??from;return end.x===to.x&&end.z===to.z?[{...to,cost:path.length}]:[];}).sort((a,b)=>a.cost-b.cost);if(!goals[0])throw Error('Lava observed adjacent native fishing shore has no complete path');await walk(goals[0].x,goals[0].z,0);}
 const current=raw.sdk.getState()?.nearbyNpcs.find(n=>n.index===spot.index&&n.id===spot.id),landed=position();if(!current||!landed||current.x!==spot.x||current.z!==spot.z||Math.max(Math.abs(current.x-landed.worldX),Math.abs(current.z-landed.worldZ))>1)throw Error('Lava observed adjacent native fishing shore changed');}catch(e){if(!parked)try{await recover();}catch{parked=true;}throw e;}};p.run=async(n,cap,stop)=>{try{return await run(n,cap,stop);}finally{await recover();}};p.deferBankRecovery=()=>parked||pending||!owner.own()||!!defer?.();}};
}
export const shiloFishingJob=(j:BankJob)=>j.family==='fishing'&&(j.recipe==='karambwanji'||j.recipe==='karambwan')&&j.bank?.x===2852&&j.bank.z===2955&&j.bank.level===0;
export async function shiloFishingSession(raw:Session,j:BankJob,requestStop:()=>boolean=()=>false,factory?:typeof import('../packages/workers/src/runecraft')['createShiloTransit']){
 const [{BotActions},{questFlags}]=await Promise.all([import('../vendor/rs-sdk/sdk/actions'),import('../packages/core/src/quest-status')]);
 const client=raw.client as any,owner=client?.executeBotAction,first=raw.sdk.getState()?.player,life=first?.lifeId,respawns=first?.respawnCount??0,hp=raw.sdk.getSkill('Hitpoints'),initialHp=hp?.level,start=raw.tick();let ended=false,returning=false,deferred=false,lost=false;void raw.ended.then(()=>{ended=true;});
 if(!shiloFishingJob(j)||!j.members||client?.membersAccount!==1||!questFlags(client)?.some(q=>q.name==='Shilo Village'&&q.state==='complete')||!first||first.level!==0||Math.max(Math.abs(first.worldX-2852),Math.abs(first.worldZ-2955))>3||typeof owner!=='function'||!Number.isSafeInteger(life)||!hp||hp.level!==hp.baseLevel||hp.level<1||(raw.sdk.getSkill('Prayer')?.baseLevel??0)<43||(raw.sdk.getState()?.prayers.prayerPoints??0)<40||raw.sdk.getState()?.autoRetaliateEnabled!==false||!Array.isArray(raw.sdk.getState()?.prayers.activePrayers)||raw.sdk.getState()!.prayers.activePrayers.some(Boolean)||j.returnTicks<400||j.cap-j.returnTicks<400)throw Error('Shilo fishing requires completed public quest, original full-health bank, Prayer43/40points, all-off controls and bounded crossing reserve');
 const alive=()=>{const p=raw.sdk.getState()?.player;if(raw.client!==client||client.executeBotAction!==owner)lost=true;return !lost&&!ended&&!!p&&!p.isDead&&p.lifeId===life&&(p.respawnCount??0)===respawns&&(raw.sdk.getSkill('Hitpoints')?.level??0)===initialHp&&raw.sdk.getStateAge()<=5000;};
 const stop=()=>!alive()||raw.tick()-start>=j.cap-20||!returning&&(requestStop()||existsSync('.practice/stop-all')||existsSync('.practice/stop-'+raw.name)||!!process.env.STOP_FILE&&existsSync(process.env.STOP_FILE)||raw.tick()-start>=j.cap-j.returnTicks);
 const guard=()=>{if(stop())throw Error('Shilo fishing original owner/life/HP/stop/budget changed');};
 const sdk=new Proxy(raw.sdk,{get(t,k,r){const v=Reflect.get(t,k,r);return typeof v==='function'?function(...a:unknown[]){if(String(k).startsWith('send'))guard();return v.apply(r,a);}:v;}}),session=Object.create(raw)as Session;Object.defineProperties(session,{sdk:{value:sdk},bot:{value:new BotActions(sdk)},direct:{value:(a:Parameters<Session['direct']>[0])=>{guard();return raw.direct(a);}}});
 const transit=(factory??(await import('../packages/workers/src/runecraft')).createShiloTransit)(session,{protectMelee:true},alive);guard();
 const recover=async()=>{returning=true;try{if(transit.pending())throw Error('Shilo transition unresolved; no repeated crossing');await transit.returnVillage(stop);}catch(e){deferred=true;throw e;}};
 return{session,attach:(p:BankProfile)=>{const run=p.run;p.prepare=async halt=>{returning=false;try{guard();await transit.outbound(()=>stop()||halt());await transit.walkNative(p.site,()=>stop()||halt());}catch(e){try{await recover();}catch(recovery){throw Error(String(e)+'; Shilo return '+String(recovery));}throw e;}};p.run=async(n,cap,halt)=>{try{return await run(n,cap,()=>stop()||halt());}finally{await recover();}};p.deferBankRecovery=()=>{returning=true;return deferred||transit.pending()||!alive();};}};
}
export type BankBatchPreparation={status:'unknown'}|{status:'ready'|'short'|'no-capacity';generation:number;amount:number;shortfalls:Record<number,number>;missingTools:number[];orderShortfalls?:Record<number,number>};
export async function runBankProfile(s:Session,j:BankRouteJob,p:BankProfile,requestStop:()=>boolean=()=>false){
 const [{accountOf,getWorld},{depositObserved,depositPack},{waitTicks,waitUntil},{goTo,sessionWalker,walkPath}]=await Promise.all([import('../packages/core/src/bot'),import('../packages/core/src/deposit'),import('../packages/core/src/ticks'),import('../packages/core/src/walk')]);
 validateBankRouteJob(j);for(const id of [...Object.keys(p.inputs).map(Number),...Object.keys(p.capacityOutputs??{}).map(Number),...p.tools,...p.outputs])if(!objPackIdSet().has(id))throw Error('bank profile native item unknown '+id);
 if([...Object.values(p.inputs),...Object.values(p.capacityOutputs??{})].some(n=>!Number.isSafeInteger(n)||n<1))throw Error('bank profile input count invalid');
 for(const tile of [p.bank,p.site])if(![tile.x,tile.z,tile.level].every(Number.isSafeInteger)||tile.level<0||tile.level>3||tile.x<0||tile.x>16383||tile.z<0||tile.z>16383)throw Error('bank profile tile invalid');
 const start=s.tick(),first=s.sdk.getState()?.player,hp0=s.sdk.getSkill('Hitpoints')?.level??0;let ended=false;void s.ended.then(()=>{ended=true;});
 const initialLife=first?.lifeId;
 const inv=()=>s.sdk.getInventory(),count=(id:number)=>inv().filter(i=>i.id===id).reduce((n,i)=>n+i.count,0),bankCount=(id:number)=>(s.bankObservation?.()?.items??[]).filter(i=>i.id===id).reduce((n,i)=>n+i.count,0);
 const related=new Set([...Object.keys(p.inputs).map(Number),...p.tools,...p.outputs]);
 const protectedPack=new Map(inv().filter(i=>!related.has(i.id)).map(i=>[i.id,count(i.id)]));
 const dead=()=>{const st=s.sdk.getState()?.player;return ended||!first||!st||st.isDead||st.lifeId!==initialLife||(s.sdk.getSkill('Hitpoints')?.level??0)<=0;};
 const stop=()=>dead()||requestStop()||existsSync(`.practice/stop-${s.name}`)||existsSync('.practice/stop-all')||s.tick()-start>=j.cap-j.returnTicks||(s.sdk.getSkill('Hitpoints')?.level??0)<hp0;
 const returningStop=()=>dead()||s.tick()-start>=j.cap;
 const observedBank=()=>{const at=s.sdk.getState()?.player;return !dead()&&!!at&&at.level===p.bank.level&&Math.max(Math.abs(at.worldX-p.bank.x),Math.abs(at.worldZ-p.bank.z))<=3;};
 const selfBanked=['inventory','wine','bones'].includes(j.family);
 const fastDirect=hasFastBankDirect(s)&&(typeof(s.client as {collectBotState?:unknown}|undefined)?.collectBotState==='function'||(s as {directBurst?:boolean}).directBurst===true);
 const bankWait=(pred:()=>boolean,timeoutTicks:number)=>waitUntil(s,pred,{timeoutTicks});
 let cachedWalker:ReturnType<typeof sessionWalker>|undefined;
 let completed=0,trips=0,banked:Record<number,number>={},failure='',atBank=observedBank(),recoveryDeferred=false,preparation:BankBatchPreparation|undefined=selfBanked?undefined:{status:'unknown'};
 // Failed cooks and bad wine consume inputs without XP. The estimate starts the order; only the observed base
 // level ends a training job. Replacement units remain bounded by owned stock, the stop checks and the tick cap.
 const targetMet=()=>{if(j.targetLevel===undefined)return completed>=j.target;const base=s.sdk.getSkill('Cooking')?.baseLevel;if(!Number.isSafeInteger(base)||base!<1||base!>99)throw Error('bank job Cooking base level unknown');return base!>=j.targetLevel;};
 const travel=async(to:Tile,returning=false)=>{atBank=observedBank();const check=returning?returningStop:stop;if(check())throw Error('bank job stopped before travel');const atStart=s.sdk.getState()?.player,tol=bankTravelTolerance(j.family,to===p.site);if(atStart&&atStart.level===to.level&&Math.max(Math.abs(atStart.worldX-to.x),Math.abs(atStart.worldZ-to.z))<=tol)return;const controller=new AbortController(),off=s.onTick(()=>{if(check())controller.abort('bank job travel bound');});try{const from=s.sdk.getState()?.player,remaining=Math.max(1,j.cap-(s.tick()-start));const result=from&&from.level===to.level&&Math.max(Math.abs(from.worldX-to.x),Math.abs(from.worldZ-to.z))<=128?await walkPath(await(cachedWalker??=sessionWalker(s)),[{...to,tol}],{stop:check}):await goTo(s,await getWorld(),to,accountOf(s),{signal:controller.signal,legTimeoutTicks:Math.min(120,remaining),maxRetriesPerLeg:1});if(!result.ok)throw Error('bank job route '+result.detail);const at=s.sdk.getState()?.player;atBank=!!at&&at.level===p.bank.level&&Math.max(Math.abs(at.worldX-p.bank.x),Math.abs(at.worldZ-p.bank.z))<=3;}finally{off();atBank=observedBank();}};
 const open=async()=>{
  if(returningStop())throw Error('bank job bank budget exhausted');
  const st0=s.sdk.getState();
  if(st0?.bank?.isOpen&&s.bankObservation?.())return;
  if(st0?.interface?.isOpen||st0?.dialog?.isOpen||st0?.modalOpen){
   await s.sdk.sendCloseModal();
   await waitUntil(s,()=>!s.sdk.getState()?.interface?.isOpen&&!s.sdk.getState()?.dialog?.isOpen,{timeoutTicks:8});
  }
  const g=s.bankObservation?.()?.generation??-1;
  if(typeof s.sdk.sendInteractLoc==='function'){
   const booth=(s.sdk.getState()?.nearbyLocs??[]).filter(l=>/bank (booth|chest)/i.test(l.name)&&l.distance<=3&&l.reachable!==false).sort((a,b)=>a.distance-b.distance).find(l=>l.optionsWithIndex?.some(o=>/^bank$/i.test(o.text)||/use.quickly/i.test(o.text)));
   const op=booth?.optionsWithIndex.find(o=>/use.quickly/i.test(o.text))??booth?.optionsWithIndex.find(o=>/^bank$/i.test(o.text));
   if(booth&&op){
    const r=await s.sdk.sendInteractLoc(booth.x,booth.z,booth.id,op.opIndex);
    if(r.success&&await waitUntil(s,()=>!!s.sdk.getState()?.bank?.isOpen&&(s.bankObservation?.()?.generation??-1)>g,{timeoutTicks:8}))return;
   }
  }
  const result=await s.bot.openBank();
  if(!result.success||!await waitUntil(s,()=>!!s.sdk.getState()?.bank?.isOpen&&(s.bankObservation?.()?.generation??-1)>g,{timeoutTicks:12}))throw Error('bank job fresh bank unavailable');
 };
 const secure=async(credit:boolean)=>{
  await open();
  const toDeposit=[...related].filter(id=>inv().some(i=>i.id===id));
  if(!toDeposit.length)return;
  if(fastDirect){
   const beforeCounts=new Map(toDeposit.map(id=>[id,count(id)]));
   if(toDeposit.length>=2){
    await depositPack(s,item=>!related.has(item.id));
    for(const id of toDeposit){const n=(beforeCounts.get(id)??0)-count(id);if(credit&&p.outputs.includes(id))banked[id]=(banked[id]??0)+n;}
    return;
   }
   const singleId=toDeposit[0]!;
   if(singleId!==995){
    const item=inv().find(i=>i.id===singleId)!;
    const before=beforeCounts.get(singleId)!,obs0=s.bankObservation?.(),gen0=obs0?.generation??-1,bankBefore=bankCount(singleId);
    const res=await depositBatchFast(s,[{id:singleId,amount:-1}],bankWait,{timeoutTicks:10,requireObservation:true});
    const obs1=s.bankObservation?.();
    if(res.ok&&count(singleId)===0&&obs1&&obs1.generation>gen0&&bankCount(singleId)===bankBefore+before){
     console.log('DEPOSIT_RECEIPT '+JSON.stringify({account:s.name,itemId:singleId,name:item.name,amount:before,packBefore:before,packAfter:0,bankBefore,bankAfter:bankBefore+before,generationBefore:gen0,generationAfter:obs1.generation,at:obs1.at,tick:s.tick(),sdkSuccess:true}));
     if(credit&&p.outputs.includes(singleId))banked[singleId]=(banked[singleId]??0)+before;
     return;
    }
   }
  }
  for(const id of toDeposit){const item=inv().find(i=>i.id===id);if(item){const n=await depositObserved(s,item);if(credit&&p.outputs.includes(id))banked[id]=(banked[id]??0)+n;}}
 };
 try{
  if(!first||hp0<1)throw Error('bank job initial state missing');await travel(p.bank);await secure(false);
  while(!targetMet()){
   if(stop())throw Error('bank job stopped before refill');if(!selfBanked)preparation={status:'unknown'};await open();
   const remaining=j.targetLevel===undefined?j.target-completed:Math.max(1,j.target-completed);
   if(selfBanked){const amount=j.targetLevel===undefined?remaining:Math.min(j.batch,remaining),initial=Object.fromEntries(p.outputs.map(id=>[id,bankCount(id)]));await s.bot.closeBank();await p.run(amount,j.cap-j.returnTicks-(s.tick()-start),stop);completed+=amount;await travel(p.bank,true);await secure(false);for(const id of p.outputs)banked[id]=(banked[id]??0)+bankCount(id)-initial[id]!;continue;}
   const type=s.client as {objType:(id:number)=>{stackable:boolean}};
   const observation=s.bankObservation?.();if(!observation)throw Error('bank job fresh bank unavailable');
   const stackable=(id:number)=>{const value=type.objType(id)?.stackable;if(typeof value!=='boolean')throw Error('native item stackability unknown '+id);return value;},freeSlots=28-inv().length;
   const amount=fittingBankBatch(p.inputs,p.tools,Math.min(j.batch,remaining),freeSlots,stackable,p.capacityOutputs);
   if(amount<1){preparation={status:'no-capacity',generation:observation.generation,amount:0,shortfalls:{},missingTools:[]};throw Error('bank job pack cannot fit a batch');}
   const bankStock:Record<number,number>={};for(const item of observation.items)bankStock[item.id]=(bankStock[item.id]??0)+item.count;
   const options={inputs:p.inputs,tools:p.tools,outputs:p.capacityOutputs,bankStock,reserve:j.reserve,freeSlots,stackable},schedule=planBankTripSchedule({...options,target:amount}),order=planBankTripSchedule({...options,target:remaining});
   preparation={status:schedule.ready?'ready':'short',generation:observation.generation,amount,shortfalls:schedule.shortfalls,missingTools:schedule.missingTools,orderShortfalls:order.shortfalls};
   if(!schedule.ready)throw Error('bank job stock short '+JSON.stringify({inputs:schedule.shortfalls,tools:schedule.missingTools}));
   const withdrawals=new Map<number,number>();for(const id of new Set(p.tools))withdrawals.set(id,count(id)?0:1);for(const[id,n]of Object.entries(p.inputs))withdrawals.set(Number(id),(withdrawals.get(Number(id))??0)+n*amount);
   const todo=[...withdrawals].filter(([,n])=>n>0);
   if(fastDirect&&todo.length){
    if(stop())throw Error('bank job stopped before withdrawal');
    const beforeState=todo.map(([id,n])=>{const row=s.sdk.getState()?.bank.items.find(i=>i.id===id);if(!row||bankCount(id)-n<(Object.hasOwn(p.inputs,id)?j.reserve??0:0))throw Error('bank job stock short '+id);return{id,n,before:count(id),stored:bankCount(id)};});
    const gen0=s.bankObservation!()!.generation;
    let remFree=freeSlots;
    const reqs=beforeState.map((entry,idx)=>{
     const isStack=stackable(entry.id);
     const isLast=idx===beforeState.length-1;
     const useAll=isLast&&!isStack&&entry.n===remFree&&remFree>0&&entry.stored>=entry.n;
     remFree=Math.max(0,remFree-(isStack?(entry.before>0?0:1):entry.n));
     return{id:entry.id,amount:useAll?-1:entry.n};
    });
    const wRes=await withdrawBatchFast(s,reqs,bankWait,{timeoutTicks:10,requireObservation:true,asNote:false});
    const reconciled=()=>beforeState.every(e=>count(e.id)===e.before+e.n&&bankCount(e.id)===e.stored-e.n)&&(s.bankObservation?.()?.generation??-1)>gen0;
    if(!wRes.ok||(!reconciled()&&!await waitUntil(s,reconciled,{timeoutTicks:6}))){
     const failed=beforeState.find(e=>count(e.id)!==e.before+e.n||bankCount(e.id)!==e.stored-e.n);
     throw Error('bank job withdrawal does not reconcile '+(failed?.id??todo[0]![0]));
    }
   }else{
    for(const [id,n]of todo){
     if(stop())throw Error('bank job stopped before withdrawal');const row=s.sdk.getState()?.bank.items.find(i=>i.id===id);if(!row||bankCount(id)-n<(Object.hasOwn(p.inputs,id)?j.reserve??0:0))throw Error('bank job stock short '+id);const before=count(id),stored=bankCount(id),g=s.bankObservation!()!.generation;await s.bot.withdrawItem(row,n,{asNote:false});if(!await waitUntil(s,()=>count(id)===before+n&&bankCount(id)===stored-n&&(s.bankObservation?.()?.generation??-1)>g,{timeoutTicks:10}))throw Error('bank job withdrawal does not reconcile '+id);
    }
   }
   const playerNow=s.sdk.getState()?.player,siteTol=bankTravelTolerance(j.family,true),siteDist=playerNow?Math.max(Math.abs(playerNow.worldX-p.site.x),Math.abs(playerNow.worldZ-p.site.z)):Infinity;
   // MoveClickHandler.ts:31 closes the bank interface on tick 1 of walking to site; close explicitly when stationary or running prepare().
   const willWalkToSite=!p.prepare&&!!playerNow&&playerNow.level===p.site.level&&siteDist>siteTol&&siteDist<=128;
   if(!willWalkToSite){await s.bot.closeBank();if(!await waitUntil(s,()=>!s.sdk.getState()?.bank.isOpen,{timeoutTicks:8}))throw Error('bank job bank remains open');}
   await p.prepare?.(stop);await travel(p.site);console.log("BANK_JOB_PHASE "+JSON.stringify({phase:"produce",family:j.family,amount,tick:s.tick()-start,position:s.sdk.getState()?.player&&[s.sdk.getState()!.player!.worldX,s.sdk.getState()!.player!.worldZ]}));const actual=await p.run(amount,j.cap-j.returnTicks-(s.tick()-start),stop);completed+=actual??amount;trips++;
   // Cooking, fishing, jewellery (jewellery.rs2:255/337), tanning (tanner.rs2) and glass (glass.rs2) have 0 residual delay after completion.
   if(!['cooking','fishing','village-fishing','jewellery','tanning','glass'].includes(j.family))await waitTicks(s,3);
   let returnedDirect=false;
   if(fastDirect&&!selfBanked&&!p.deferBankRecovery&&typeof s.sdk.sendInteractLoc==='function'){
    const g0=s.bankObservation?.()?.generation??-1;
    const booth=(s.sdk.getState()?.nearbyLocs??[])
     .filter(l=>/bank (booth|chest)/i.test(l.name)&&l.reachable===true&&l.distance<=12&&Math.max(Math.abs(l.x-p.bank.x),Math.abs(l.z-p.bank.z))<=3&&l.optionsWithIndex?.some(o=>/^bank$/i.test(o.text)||/use.quickly/i.test(o.text)))
     .sort((a,b)=>(Math.abs(a.x-p.site.x)+Math.abs(a.z-p.site.z))-(Math.abs(b.x-p.site.x)+Math.abs(b.z-p.site.z)))[0];
    const op=booth?.optionsWithIndex.find(o=>/use.quickly/i.test(o.text))??booth?.optionsWithIndex.find(o=>/^bank$/i.test(o.text));
    if(booth&&op){
     const r=await s.sdk.sendInteractLoc(booth.x,booth.z,booth.id,op.opIndex);
     returnedDirect=!!r.success&&await waitUntil(s,()=>returningStop()||(!!s.sdk.getState()?.bank?.isOpen&&(s.bankObservation?.()?.generation??-1)>g0),{timeoutTicks:Math.min(24,Math.max(12,Math.ceil(booth.distance)*2+6))})&&!!s.sdk.getState()?.bank?.isOpen&&(s.bankObservation?.()?.generation??-1)>g0;
    }
   }
   if(!returnedDirect)await travel(p.bank,true);
   await secure(true);
  }
 }catch(error){failure=String(error);try{recoveryDeferred=p.deferBankRecovery?.()??false;}catch(decision){recoveryDeferred=true;failure+='; recovery decision '+String(decision);}try{if(!dead()&&!recoveryDeferred){for(const item of inv())if(!protectedPack.has(item.id))related.add(item.id);const stErr=s.sdk.getState();if(stErr?.interface?.isOpen||stErr?.dialog?.isOpen||stErr?.modalOpen)await s.sdk.sendCloseModal();await travel(p.bank,true);await secure(true);}}catch(recovery){failure+='; return '+String(recovery);}}
 finally{if(!dead()&&!recoveryDeferred)await s.bot.closeBank();}
 atBank=observedBank();
 if([...protectedPack].some(([id,n])=>count(id)!==n))failure+='; protected stock changed';
 if((s.sdk.getSkill('Hitpoints')?.level??0)<hp0)failure+='; health changed';
 const ok=!failure&&targetMet()&&atBank&&!dead()&&!requestStop()&&s.tick()-start<j.cap;
 return{ok,family:j.family,recipe:j.recipe,completed,trips,banked,atBank,recoveryDeferred,ticks:s.tick()-start,failure:failure||'-',...preparation?{preparation}:{},...j.targetLevel===undefined?{}:{targetLevel:j.targetLevel,level:s.sdk.getSkill('Cooking')?.baseLevel}};
}
if(import.meta.main){const account=process.argv[2],path=process.argv[3];if(!account||!path)throw Error('usage: microbot-bank-jobs.ts account job.json');const job=JSON.parse(readFileSync(path,'utf8')) as BankJob;validateBankJob(job);const [{finish,openBot},{actionSessionOwner,finishActionSession}]=await Promise.all([import('../packages/core/src/bot'),import('./microbot-a-actions')]);let stopped=false;const s=await openBot(account,{onStop:async()=>{stopped=true;}}),owner=job.fishingProtection?actionSessionOwner(s):undefined,settle=(ok:boolean,detail:string)=>owner?finishActionSession(owner,ok,detail):finish([s],ok,detail);try{const result=await runBankJob(s,job,()=>stopped);console.log('BANK_JOB '+JSON.stringify(result));await settle(result.ok,JSON.stringify(result));}catch(error){await settle(false,String(error));}}
