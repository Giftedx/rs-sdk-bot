import {test,expect} from 'bun:test';
import {createHash} from 'node:crypto';
import {inventoryRecipeExp,inventoryRecipes,parseProductionCli,productionInputReserves,productionEffect,runInventoryProduction,runInventoryBank,type ProductionIO} from '../src/bank-artisan';
test('native chicken stew and weapon poison variants append without changing any of the qualified178 descriptors',()=>{
 // Water from a cup makes each dough too (dough.rs2). Opal and pearl bolts have the levels and yields of bolts.dbrow.
 const recipes=inventoryRecipes(),cup=recipes.filter(r=>r.name.endsWith(':cup_water')),rest=recipes.filter(r=>!cup.includes(r)),qualified=rest.slice(0,178);
 expect(cup.map(r=>r.name)).toEqual(['bread','pastry','pizza','pitta'].map(d=>`dough:${d}:cup_water`));expect(recipes).toHaveLength(230);expect(createHash('sha256').update(JSON.stringify(qualified)).digest('hex')).toBe('f234c526f5e8ffeafa5c3b341212b0dc50c7d1177a48faf9a41e5dca642ee1e8');
 expect(rest.slice(178).map(r=>r.name)).toEqual([
  'prepare:chicken-stew','prepare:uncooked-stew-chicken','poison:dragon-dagger','poison:dragon-spear','poison:rune-arrow','brew:weapon_poison',
  'strip:swamp-toad',
  'decant:prayer_restore','decant2:prayer_restore','decant31:prayer_restore',
  'decant:super_attack','decant2:super_attack','decant31:super_attack',
  'decant:super_strength','decant2:super_strength','decant31:super_strength',
  'decant:super_defense','decant2:super_defense','decant31:super_defense',
  'decant:ranging_potion','decant2:ranging_potion','decant31:ranging_potion',
  'decant:super_energy','decant2:super_energy','decant31:super_energy',
  'decant:agility_potion','decant2:agility_potion','decant31:agility_potion',
  'decant:super_antipoison','decant2:super_antipoison','decant31:super_antipoison',
  'grind:chocolate_bar','combine:crystal-key',
  'decant:super_restore','decant2:super_restore','decant31:super_restore',
  'decant:magic_potion','decant2:magic_potion','decant31:magic_potion',
  'decant:zamorak_potion','decant2:zamorak_potion','decant31:zamorak_potion',
  'decant:restore_potion','decant2:restore_potion','decant31:restore_potion',
  'decant:antipoison','decant2:antipoison','decant31:antipoison',
 ]);
 for(const[name,raw,product]of[['prepare:chicken-stew',1921,1999],['prepare:uncooked-stew-chicken',1997,2001]]as const){const r=recipes.find(r=>r.name===name)!;expect(r.inputs).toEqual([{id:raw===1921?2140:1997,units:1},{id:raw===1921?1921:2140,units:1}]);expect(r.level).toBe(25);const b={items:{[raw]:1,2140:1,995:37},xp:100},a={items:{[product]:1,995:37},xp:100};expect(productionEffect(r,b,a)).toBe('made');expect(productionEffect(r,b,{...a,items:{...a.items,995:38}})).toBe('invalid');}
});
test('every inventory recipe resolves native IDs and preserves tools in its receipt',()=>{
 const recipes=inventoryRecipes();expect(recipes.length).toBeGreaterThanOrEqual(20);
 expect(new Set(recipes.map(r=>r.name)).size).toBe(recipes.length);
 const gem=recipes.find(r=>r.name==='cut-sapphire')!;
 const b={items:{[gem.inputs[0]!.id]:1,[gem.tools[0]!]:1},xp:100};
 const a={items:{[gem.product]:1,[gem.tools[0]!]:1},xp:150};
 expect(productionEffect(gem,b,a)).toBe('made');
 expect(productionEffect(gem,b,{...a,items:{...a.items,[gem.tools[0]!]:0}})).toBe('invalid');
 expect(productionEffect(gem,b,b)).toBe('none');
 expect(productionEffect(gem,b,{...a,xp:100})).toBe('invalid');
});
test('gem failure has an exact crushed output and never counts as the desired gem',()=>{
 const r=inventoryRecipes().find(r=>r.name==='cut-opal')!;
 const b={items:{[r.inputs[0]!.id]:1,[r.tools[0]!]:1},xp:100};
 const a={items:{[r.lossProduct!]:1,[r.tools[0]!]:1},xp:104};
 expect(productionEffect(r,b,a)).toBe('loss');
 expect(productionEffect(r,b,{...a,items:{...a.items,995:1}})).toBe('invalid');
});
test('native recipe tables cover leather menus and thread consumption without accepting extra losses',()=>{
 const r=inventoryRecipes().find(r=>r.name==='leather:leather_gloves')!;
 expect(r.menu).toBe('leather_crafting:com_116');
 const thread=r.optionalInputs![0]!,raw=r.inputs[0]!;
 const b={items:{[raw.id]:raw.units,[r.tools[0]!]:1,[thread]:2},xp:100};
 const a={items:{[r.product]:1,[r.tools[0]!]:1,[thread]:2},xp:113.8};
 expect(productionEffect(r,b,a)).toBe('made');
 expect(productionEffect(r,b,{...a,items:{...a.items,[thread]:1}})).toBe('made');
 expect(productionEffect(r,b,{...a,items:{...a.items,[thread]:0}})).toBe('invalid');
 expect(inventoryRecipes().find(r=>r.name==='glass:stafforb')!.menu).toBe('glass_crafting:com_11');
 expect(inventoryRecipes().filter(r=>r.name.startsWith('bow-string:')).length).toBe(12);
 expect(inventoryRecipes().find(r=>r.name==='cut-bow:unstrung_shortbow')!.menu).toBe('skill_multi3:make1_b');
 expect(inventoryRecipes().find(r=>r.name==='cut-bow:unstrung_magic_longbow')!.menu).toBe('skill_multi2:make1_b');
});
test('native bankstanding recipes include herb identification and named mixtures',()=>{
 const recipes=inventoryRecipes();
 expect(recipes.find(r=>r.name==='identify:guam_leaf')).toMatchObject({skill:'Herblore',level:3,xp:true,itemOption:1});
 expect(recipes.find(r=>r.name==='brew:3dose1attack')!.inputs.length).toBe(2);
 expect(recipes.find(r=>r.name==='brew:unf_guam_potion')).toMatchObject({level:3,xp:false});
 expect(recipes.find(r=>r.name==='darts:bronze_dart')!.productUnits).toBe(10);
 const small=recipes.find(r=>r.name==='bolt-tips:pearl_bolttips')!,large=recipes.find(r=>r.name==='bolt-tips:pearl_bolttips:bigoysterpearls')!;
 expect(small.product).toBe(large.product);expect(small.inputs[0]!.id).not.toBe(large.inputs[0]!.id);
 expect([small.productUnits,large.productUnits]).toEqual([2,25]);
});
test('dough and cake require exact returned containers',()=>{
 const r=inventoryRecipes().find(r=>r.name==='dough:bread:jug_water')!,items=Object.fromEntries(r.inputs.map(i=>[i.id,i.units]));
 const after=Object.fromEntries([{id:r.product,units:1},...r.byproducts!].map(i=>[i.id,i.units]));
 expect(productionEffect(r,{items,xp:0},{items:after,xp:0})).toBe('made');
 delete after[r.byproducts![0]!.id];expect(productionEffect(r,{items,xp:0},{items:after,xp:0})).toBe('invalid');
 expect(inventoryRecipes().find(r=>r.name==='prepare:cake')!.inputs.length).toBe(4);
});
test('finite recipe runner stops at target, banks products and bounds failed actions',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='pie-shell')!;let t=0,n=0,stored=0;
 let items:Record<number,number>={};
 const io:ProductionIO={tick:()=>t,stopped:()=>false,level:()=>99,read:()=>({items:{...items},xp:0}),
  prepare:async()=>{items=Object.fromEntries(r.inputs.map(i=>[i.id,i.units]));return true;},
  use:async()=>{t++;n++;items={[r.product]:1};},wait:async()=>{},
  deposit:async()=>{stored++;items={};return 1;},close:async()=>{}};
 expect(await runInventoryProduction(io,r,{maximum:3,cap:20,maxAttempts:3})).toMatchObject({ok:true,made:3,banked:3,attempts:3});
 expect(n).toBe(3);expect(stored).toBe(3);
 io.use=async()=>{t++;};
 expect((await runInventoryProduction(io,r,{maximum:3,cap:20,maxAttempts:3})).ok).toBe(false);
 expect(stored).toBe(3);
});
test('a best-effort order ends ok when the inputs run out after one unit or more, and fails with none made or at the cap',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='brew:unf_torstol_potion')!;let t=0,stock=0,stored=0,fault=false;
 let items:Record<number,number>={};
 const io:ProductionIO={tick:()=>t,stopped:()=>false,level:()=>99,read:()=>({items:{...items},xp:0}),
  prepare:async()=>{if(stock<1)return fault?false:'spent';stock--;items=Object.fromEntries(r.inputs.map(i=>[i.id,i.units]));return true;},
  use:async()=>{t++;items={[r.product]:1};},wait:async()=>{},
  deposit:async()=>{stored++;items={};return 1;},close:async()=>{}};
 stock=2;expect(await runInventoryProduction(io,r,{maximum:5,cap:20,maxAttempts:5,partial:true})).toMatchObject({ok:true,made:2,banked:2,attempts:2,failure:'-'});
 expect(stored).toBe(2);
 // An exact order with the same stock fails, as does a best-effort order with no input at all.
 stock=2;expect(await runInventoryProduction(io,r,{maximum:5,cap:20,maxAttempts:5})).toMatchObject({ok:false,made:2,failure:'Error: production inputs unavailable'});
 stock=0;expect(await runInventoryProduction(io,r,{maximum:5,cap:20,maxAttempts:5,partial:true})).toMatchObject({ok:false,made:0,failure:'Error: production inputs unavailable'});
 // The limit still ends the run, and the tick cap still fails it.
 stock=9;expect(await runInventoryProduction(io,r,{maximum:5,cap:20,maxAttempts:5,partial:true})).toMatchObject({ok:true,made:5,banked:5});
 stock=9;expect(await runInventoryProduction(io,r,{maximum:5,cap:3,maxAttempts:5,partial:true})).toMatchObject({ok:false,made:3,failure:'Error: production target incomplete'});
 // A preparation fault after two units is not "inputs spent": the bank can still hold inputs, so the order fails.
 fault=true;stock=2;expect(await runInventoryProduction(io,r,{maximum:5,cap:20,maxAttempts:5,partial:true})).toMatchObject({ok:false,made:2,failure:'Error: production inputs unavailable'});
});
for(const fault of ['none','withdraw','close'] as const)test('SDK adapter, best-effort order: '+(fault==='none'?'an input that the bank no longer holds ends the order ok':'a '+fault+' fault with inputs in the bank fails the order'),async()=>{
 const r=inventoryRecipes().find(r=>r.name==='pie-shell')!;
 let pack:{id:number;slot:number;name:string;count:number}[]=[],generation=1,tick=0,bankOpen=false;const callbacks=new Set<()=>void>();
 // The bank holds inputs for 2 units with no fault, and for 4 units when a fault stops the order after the first unit.
 const stock=new Map([...r.inputs.map(i=>[i.id,i.units*(fault==='none'?2:4)] as [number,number]),...r.tools.map(id=>[id,1] as [number,number])]);
 const bankItems=()=>[...stock].filter(([,count])=>count>0).map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const add=(id:number,n:number)=>{const p=pack.find(i=>i.id===id);if(p)p.count+=n;else pack.push({id,count:n,slot:pack.length,name:'item-'+id});};
 const effect=()=>{tick++;for(const i of r.inputs)add(i.id,-i.units);add(r.product,r.productUnits??1);};
 const firstUnit=()=>(stock.get(r.product)??0)<1;
 const s={name:'fixture',tick:()=>tick,ended:new Promise(()=>{}),onTick:(f:()=>void)=>{callbacks.add(f);return()=>callbacks.delete(f);},
  sdk:{getInventory:()=>pack.filter(i=>i.count>0),getSkill:()=>({level:99}),getSkillXp:()=>100,getDialog:()=>({isOpen:false}),
   getState:()=>({player:{lifeId:1},inventory:pack.filter(i=>i.count>0),bank:{isOpen:bankOpen,noteMode:false,items:bankItems()},interface:{isOpen:false}}),
   sendUseItemOnItem:async()=>{effect();return{success:true};},sendUseItem:async()=>{effect();return{success:true};},sendClickComponent:async()=>{effect();return{success:true};}},
  bankObservation:()=>({generation,items:bankItems().map(({slot,...i})=>i)}),
  bot:{openBank:async()=>{bankOpen=true;generation++;return{success:true};},
   closeBank:async()=>{if(fault==='close'&&!firstUnit()&&pack.some(i=>i.count>0))return;bankOpen=false;},
   withdrawItem:async(target:{id:number},n:number)=>{if(fault==='withdraw'&&!firstUnit())return{success:false};stock.set(target.id,stock.get(target.id)!-n);add(target.id,n);generation++;return{success:true};},
   depositItem:async(item:{id:number})=>{const p=pack.find(i=>i.id===item.id)!;stock.set(p.id,(stock.get(p.id)??0)+p.count);p.count=0;generation++;return{success:true};}},
  direct:async()=>({success:true})};
 // The clock runs, so a wait for a bank close that never comes ends at its tick limit.
 const timer=setInterval(()=>{tick++;for(const f of callbacks)f();},1);
 const result=await runInventoryBank(s as any,r,{maximum:5,cap:200,maxAttempts:5,partial:true}).finally(()=>clearInterval(timer));
 if(fault==='none'){expect(result).toMatchObject({ok:true,made:2,banked:2,attempts:2,failure:'-'});for(const i of r.inputs)expect(stock.get(i.id)).toBe(0);}
 else{expect(result).toMatchObject({ok:false,made:1,banked:1});expect(result.failure).toContain('inputs unavailable');for(const i of r.inputs)expect((stock.get(i.id)??0)+(pack.find(p=>p.id===i.id)?.count??0)).toBe(i.units*3);}
});
for(const name of ['pie-shell','glass:stafforb','leather:leather_gloves','identify:guam_leaf','darts:bronze_dart','dough:bread:jug_water','prepare:cake','pie-shell-stale-modal','bow-string:shortbow','bow-string:shortbow-mutable-reserve','poison:dragon-dagger','poison:dragon-spear','poison:rune-arrow','brew:weapon_poison'])test('SDK adapter: '+name,async()=>{
 const r=inventoryRecipes().find(r=>r.name===name.replace('-stale-modal','').replace('-mutable-reserve',''))!,units=r.productUnits??1;
 let pack:{id:number;slot:number;name:string;count:number}[]=[],generation=1,tick=0,xp=100,modal=name.endsWith('-stale-modal'),bankOpen=false;
 const stringJob=name.startsWith('bow-string:shortbow');
 const stock=new Map([...r.inputs.map(i=>[i.id,i.units*2] as [number,number]),...r.tools.map(id=>[id,1] as [number,number]),...(r.optionalInputs??[]).map(id=>[id,2] as [number,number])]);
 if(stringJob)stock.set(1777,3);
 const bankItems=()=>[...stock].map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const add=(id:number,n:number)=>{const p=pack.find(i=>i.id===id);if(p)p.count+=n;else pack.push({id,count:n,slot:pack.length,name:'item-'+id});};
 const effect=()=>{tick++;for(const i of r.inputs)add(i.id,-i.units);add(r.product,units);for(const i of r.byproducts??[])add(i.id,i.units);if(r.xp)xp+=25;modal=false;};
 const s={name:'fixture',tick:()=>tick,ended:new Promise(()=>{}),onTick:()=>()=>{},
  sdk:{getInventory:()=>pack.filter(i=>i.count>0),getSkill:()=>({level:99}),getSkillXp:()=>xp,getDialog:()=>({isOpen:modal}),
   getState:()=>({player:{lifeId:1},inventory:pack.filter(i=>i.count>0),bank:{isOpen:bankOpen,noteMode:false,items:bankItems()},interface:{isOpen:modal}}),
   sendUseItemOnItem:async(source:number,target:number)=>{expect(pack.find(i=>i.slot===source)).toBeDefined();expect(pack.find(i=>i.slot===target)).toBeDefined();if(r.menu)modal=true;else effect();return{success:true};},
   sendUseItem:async(slot:number,option:number)=>{expect(pack.find(i=>i.slot===slot)?.id).toBe(r.inputs[0]!.id);expect(option).toBe(1);effect();return{success:true};},
   sendClickComponent:async(id:number)=>{const {componentId}=await import('../../core/src/logout');expect(id).toBe(componentId(r.menu!));effect();return{success:true};}},
  bankObservation:()=>({generation,items:bankItems().map(({slot,...i})=>i)}),
  bot:{openBank:async()=>{if(modal)return{success:true};modal=true;bankOpen=true;generation++;return{success:true};},closeBank:async()=>{modal=false;bankOpen=false;},
   withdrawItem:async(target:{id:number;slot:number},n:number,o:{asNote:boolean})=>{expect(bankOpen).toBe(true);expect(o.asNote).toBe(false);expect(Number.isInteger(target.slot)).toBe(true);expect(bankItems()[target.slot]?.id).toBe(target.id);stock.set(target.id,stock.get(target.id)!-n);add(target.id,n);generation++;return{success:true};},
   depositItem:async(item:{id:number})=>{const p=pack.find(i=>i.id===item.id)!;stock.set(p.id,(stock.get(p.id)??0)+p.count);p.count=0;generation++;return{success:true};}},
  direct:async()=>{modal=false;return{success:true};}};
 const inputReserves:Record<number,number>={50:0};const pending=runInventoryBank(s as any,r,{maximum:stringJob?2:units,cap:40,maxAttempts:stringJob?2:1,members:true,...stringJob?{reserve:1,inputReserves}:{}});
 if(name.endsWith('-mutable-reserve')){inputReserves[50]=99;inputReserves[1777]=99;}
 const result=await pending;
 expect(result).toMatchObject({ok:true,made:stringJob?2:units,banked:stringJob?2:units,attempts:stringJob?2:1});
 expect(stock.get(r.product)).toBe(stringJob?2:units);for(const i of r.inputs)expect(stock.get(i.id)).toBe(stringJob?(i.id===50?0:1):i.units);
});
test('cached bank rows without a fresh open generation never authorize a withdrawal',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='pie-shell')!;let tick=0,bankOpen=false,withdrawals=0;const callbacks=new Set<()=>void>();
 const s:any={tick:()=>tick,ended:new Promise(()=>{}),onTick:(f:()=>void)=>{callbacks.add(f);return()=>callbacks.delete(f)},sdk:{getInventory:()=>[],getSkill:()=>({level:99}),getSkillXp:()=>0,getState:()=>({player:{lifeId:1},inventory:[],bank:{isOpen:bankOpen,noteMode:false,items:[]},interface:{isOpen:false}})},bankObservation:()=>({generation:1,items:[]}),bot:{openBank:async()=>{bankOpen=true;return{success:true}},closeBank:async()=>{bankOpen=false},withdrawItem:async()=>{withdrawals++;return{success:true}}}};
 const timer=setInterval(()=>{tick++;for(const f of callbacks)f();},1);try{const result=await runInventoryBank(s,r,{maximum:1,cap:40,maxAttempts:1});expect(result.ok).toBe(false);expect(result.failure).toContain('fresh bank');expect(withdrawals).toBe(0);}finally{clearInterval(timer)}
});

for(const stopAt of ['open','withdraw'] as const)test('inventory preparation stops after an awaited bank '+stopAt,async()=>{
 const recipe=inventoryRecipes().find(r=>r.name==='pie-shell')!,player={lifeId:1,respawnCount:0};
 const stock=new Map(recipe.inputs.map(i=>[i.id,i.units])),pack:{id:number;slot:number;name:string;count:number}[]=[];
 const inputs:string[]=[];let stopped=false,bankOpen=false,generation=0;
 const bankItems=()=>[...stock].map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const s:any={name:'Owned',tick:()=>0,ended:new Promise(()=>{}),onTick:()=>()=>{},
  sdk:{getInventory:()=>pack,getSkill:()=>({level:99}),getSkillXp:()=>0,getDialog:()=>({isOpen:false}),
   getState:()=>({player,inventory:pack,bank:{isOpen:bankOpen,items:bankItems()},interface:{isOpen:false},dialog:{isOpen:false}}),
   sendUseItemOnItem:async()=>{inputs.push('produce');return{success:true};}},
  bankObservation:()=>({generation,items:bankItems()}),
  bot:{openBank:async()=>{inputs.push('open');bankOpen=true;generation++;await Promise.resolve();if(stopAt==='open')stopped=true;return{success:true};},
   withdrawItem:async(item:{id:number},count:number)=>{inputs.push('withdraw:'+item.id);stock.set(item.id,stock.get(item.id)!-count);pack.push({id:item.id,count,slot:pack.length,name:'item-'+item.id});generation++;await Promise.resolve();if(stopAt==='withdraw')stopped=true;return{success:true};},
   closeBank:async()=>{inputs.push('close');bankOpen=false;}},direct:async()=>{inputs.push('control');return{success:true};}};
 const result=await runInventoryBank(s,recipe,{maximum:1,cap:40,maxAttempts:1,stop:()=>stopped});
 expect(result).toMatchObject({ok:false,made:0,banked:0,attempts:0,failure:'production session stopped'});
 expect(inputs).toEqual(stopAt==='open'?['open']:['open','withdraw:'+recipe.inputs[0]!.id]);
 for(const input of recipe.inputs)expect((stock.get(input.id)??0)+pack.filter(i=>i.id===input.id).reduce((n,i)=>n+i.count,0)).toBe(input.units);
});
for(const [name,stopAt] of [['pie-shell','modal-close'],['identify:guam_leaf','modal-close'],['pie-shell','deposit-open']] as const)test('inventory adapter stops during '+stopAt+' for '+name,async()=>{
 const recipe=inventoryRecipes().find(r=>r.name===name)!;
 const pack=recipe.inputs.map((i,slot)=>({id:i.id,count:i.units,slot,name:'item-'+i.id})),stock=new Map<number,number>();
 const inputs:string[]=[];let stopped=false,bankOpen=false,modal=false,generation=0,opens=0,xp=100;
 const inventory=()=>pack.filter(i=>i.count>0),items=()=>[...stock].map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const produce=async()=>{inputs.push('produce');for(const i of recipe.inputs)pack.find(p=>p.id===i.id)!.count-=i.units;pack.push({id:recipe.product,count:1,slot:pack.length,name:'item-'+recipe.product});if(recipe.xp)xp+=25;return{success:true};};
 const s:any={name:'Owned',tick:()=>0,ended:new Promise(()=>{}),onTick:()=>()=>{},
  sdk:{getInventory:inventory,getSkill:()=>({level:99}),getSkillXp:()=>xp,getDialog:()=>({isOpen:modal}),
   getState:()=>({player:{lifeId:1,respawnCount:0},inventory:inventory(),bank:{isOpen:bankOpen,items:items()},interface:{isOpen:modal},dialog:{isOpen:modal}}),
   sendUseItemOnItem:produce,sendUseItem:produce},
  bankObservation:()=>({generation,items:items()}),
  bot:{openBank:async()=>{inputs.push('open');opens++;bankOpen=true;generation++;await Promise.resolve();if(stopAt==='deposit-open'&&opens===2)stopped=true;return{success:true};},
   closeBank:async()=>{inputs.push('close');bankOpen=false;modal=stopAt==='modal-close';},
   depositItem:async(item:{id:number})=>{inputs.push('deposit');const p=pack.find(i=>i.id===item.id)!;stock.set(p.id,(stock.get(p.id)??0)+p.count);p.count=0;generation++;return{success:true};}},
  direct:async()=>{inputs.push('closeModal');modal=false;await Promise.resolve();stopped=true;return{success:true};}};
 const result=await runInventoryBank(s,recipe,{maximum:1,cap:40,maxAttempts:1,members:true,stop:()=>stopped});
 expect(result).toMatchObject({ok:false,made:stopAt==='modal-close'?0:1,banked:0,attempts:1,failure:'production session stopped'});
 expect(inputs).toEqual(stopAt==='modal-close'?['open','close','closeModal']:['open','close','produce','open']);
 if(stopAt==='modal-close')for(const input of recipe.inputs)expect(inventory().find(i=>i.id===input.id)?.count).toBe(input.units);
 else expect(inventory()).toEqual([{id:recipe.product,count:1,slot:recipe.inputs.length,name:'item-'+recipe.product}]);
 expect(stock.size).toBe(0);
});
test('dough checks the actual 28 occupied inventory slots before native menu dispatch',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='dough:bread:jug_water')!;let uses=0,open=true;
 const pack=[...Array.from({length:26},(_,slot)=>({id:590,count:1,slot,name:'Tinderbox'})),...r.inputs.map((i,n)=>({id:i.id,count:1,slot:26+n,name:'input'}))];
 const s:any={tick:()=>0,ended:new Promise(()=>{}),sdk:{getInventory:()=>pack,getSkill:()=>({level:99}),getSkillXp:()=>0,getState:()=>({player:{lifeId:1},inventory:pack,bank:{isOpen:open,noteMode:false,items:[]},interface:{isOpen:open}}),sendUseItemOnItem:async()=>{uses++;return{success:true}}},bankObservation:()=>({generation:1,items:[]}),bot:{closeBank:async()=>{open=false}}};
 const result=await runInventoryBank(s,r,{maximum:1,cap:40,maxAttempts:1});expect(result.ok).toBe(false);expect(result.failure).toContain('inputs unavailable');expect(uses).toBe(0);
});

import{mkdirSync,mkdtempSync,writeFileSync,rmSync}from'node:fs';import{resolve,join,dirname,basename}from'node:path';import{pathToFileURL}from'node:url';
test('actual inventory bank consumer observes a declared role stop before every bank or production input in an isolated cwd',()=>{
 const base=resolve(import.meta.dir,'../../../.practice/microbot-ports');mkdirSync(base,{recursive:true});const dir=mkdtempSync(join(base,'production-role-unit-')),role=join(dir,'owned-role.stop'),url=pathToFileURL(resolve(import.meta.dir,'../src/bank-artisan/index.ts')).href;writeFileSync(role,'isolated owned unit stop');
 const code=`import{runInventoryBank}from${JSON.stringify(url)};import assert from'node:assert/strict';let inputs=0;const input=async()=>{inputs++;throw Error('stopped consumer dispatched');};const s={name:'Owned',tick:()=>0,ended:new Promise(()=>{}),sdk:{getState:()=>({player:{lifeId:1,respawnCount:0},inventory:[],bank:{isOpen:false,items:[]},interface:{isOpen:false}}),getInventory:()=>[],getSkill:()=>({level:99}),getSkillXp:()=>0},bot:new Proxy({},{get:()=>input}),direct:input};const r=await runInventoryBank(s,{name:'unit',inputs:[{id:1,units:1},{id:2,units:1}],tools:[],product:3,skill:'Crafting',level:1,xp:false,members:false,source:'unit'},{maximum:1,cap:20,maxAttempts:1});assert.equal(r.ok,false);assert.equal(r.attempts,0);assert.equal(inputs,0);assert.equal(r.failure,'production session stopped');console.log('PRODUCTION_ROLE_STOP_ZERO_INPUT');`;
 try{const p=Bun.spawnSync(['bun','-e',code],{cwd:dir,env:{...process.env,STOP_FILE:role},stdout:'pipe',stderr:'pipe',timeout:30000,windowsHide:true});expect(p.exitCode).toBe(0);expect(p.stderr.toString()).toBe('');expect(p.stdout.toString()).toContain('PRODUCTION_ROLE_STOP_ZERO_INPUT');}finally{if(dirname(resolve(dir))!==base||!basename(dir).startsWith('production-role-unit-'))throw Error('unexpected own test directory');rmSync(dir,{recursive:true,force:true});}
});

test('actual inventory adapter rejects a mutable player life or respawn replacement after one paid effect',()=>{
 const base=resolve(import.meta.dir,'../../../.practice/microbot-ports');mkdirSync(base,{recursive:true});const dir=mkdtempSync(join(base,'production-life-unit-')),url=pathToFileURL(resolve(import.meta.dir,'../src/bank-artisan/index.ts')).href;
 const code=`import{runInventoryBank,inventoryRecipes}from${JSON.stringify(url)};import assert from'node:assert/strict';for(const field of['none','lifeId','respawnCount']){const r=inventoryRecipes().find(r=>r.name==='pie-shell'),player={lifeId:1,respawnCount:0},stock=new Map;let slot=0,pack=r.inputs.flatMap(i=>Array.from({length:i.units*2},()=>({id:i.id,count:1,slot:slot++,name:'item-'+i.id}))),bankOpen=false,generation=0,tick=0,uses=0,changed=false,afterReplacement=0;const event=()=>{if(changed)afterReplacement++;},bankItems=()=>[...stock].map(([id,count],slot)=>({id,count,slot,name:'item-'+id})),s={name:'Owned',tick:()=>tick,ended:new Promise(()=>{}),sdk:{getInventory:()=>pack.filter(i=>i.count>0),getSkill:()=>({level:99}),getSkillXp:()=>0,getDialog:()=>({isOpen:false}),getState:()=>({player,inventory:pack.filter(i=>i.count>0),bank:{isOpen:bankOpen,items:bankItems()},interface:{isOpen:bankOpen}}),sendUseItemOnItem:async()=>{event();uses++;tick++;for(const i of r.inputs){let left=i.units;for(const row of pack.filter(p=>p.id===i.id&&p.count>0)){const n=Math.min(left,row.count);row.count-=n;left-=n;}}pack.push({id:r.product,count:1,slot:slot++,name:'item-'+r.product});if(uses===1&&field!=='none'){player[field]++;changed=true;}return{success:true};}},bankObservation:()=>({generation,items:bankItems()}),bot:{openBank:async()=>{event();bankOpen=true;generation++;return{success:true};},closeBank:async()=>{event();bankOpen=false;},depositItem:async(item)=>{event();const rows=pack.filter(i=>i.id===item.id&&i.count>0),count=rows.reduce((n,i)=>n+i.count,0);stock.set(item.id,(stock.get(item.id)??0)+count);for(const row of rows)row.count=0;generation++;return{success:true};}},direct:async()=>{event();return{success:true};}};const result=await runInventoryBank(s,r,{maximum:2,cap:40,maxAttempts:2});if(field==='none'){assert.equal(result.ok,true);assert.equal(uses,2);assert.equal(result.banked,2);}else{assert.equal(result.ok,false,field+' replacement accepted');assert.equal(uses,1,field+' dispatched another production action');assert.equal(afterReplacement,0,field+' performed bank/control input after replacement');assert.equal(result.attempts,1);}}console.log('INVENTORY_SCALAR_LIFE_OK');`;
 try{const p=Bun.spawnSync(['bun','-e',code],{cwd:dir,env:{...process.env,STOP_FILE:''},stdout:'pipe',stderr:'pipe',timeout:30000,windowsHide:true});if(p.exitCode!==0)throw Error(p.stderr.toString()||p.stdout.toString());expect(p.exitCode).toBe(0);expect(p.stderr.toString()).toBe('');expect(p.stdout.toString()).toContain('INVENTORY_SCALAR_LIFE_OK');}finally{if(dirname(resolve(dir))!==base||!basename(dir).startsWith('production-life-unit-'))throw Error('unexpected own test directory');rmSync(dir,{recursive:true,force:true});}
});

test('per-input reserve overrides are explicit canonical inputs; default reserve remains uniform',()=>{const r=inventoryRecipes().find(r=>r.name==='bow-string:shortbow')!;expect(productionInputReserves(r,1)).toEqual({50:1,1777:1});expect(productionInputReserves(r,1,{50:0})).toEqual({50:0,1777:1});for(const bad of[{841:0},{50:-1},{50:0.5}] as Record<number,number>[])expect(()=>productionInputReserves(r,1,bad)).toThrow();});

test('weapon poison recipes target canonical unpoisoned items, weapon_poison, poisoned outputs, and empty vials',()=>{
 const byName=new Map(inventoryRecipes().map(r=>[r.name,r]));
 expect(byName.get('poison:dragon-dagger')).toMatchObject({inputs:[{id:1215,units:1},{id:187,units:1}],product:1231,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('poison:dragon-spear')).toMatchObject({inputs:[{id:1249,units:1},{id:187,units:1}],product:1263,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('poison:rune-arrow')).toMatchObject({inputs:[{id:892,units:5},{id:187,units:1}],product:893,productUnits:5,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('brew:weapon_poison')).toMatchObject({inputs:[{id:241,units:1},{id:105,units:1}],product:187,level:60,xp:true,members:true});
 expect(byName.get('strip:swamp-toad')).toMatchObject({inputs:[{id:2150,units:1}],product:2152,itemOption:1,level:1,xp:false,members:true});
 expect(byName.get('decant:prayer_restore')).toMatchObject({inputs:[{id:139,units:2}],product:2434,byproducts:[{id:141,units:1}],level:1,xp:false,members:true});
 expect(byName.get('decant2:super_energy')).toMatchObject({inputs:[{id:3020,units:2}],product:3016,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('decant31:agility_potion')).toMatchObject({inputs:[{id:3034,units:1},{id:3038,units:1}],product:3032,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('grind:chocolate_bar')).toMatchObject({inputs:[{id:1973,units:1}],tools:[233],product:1975,level:1,xp:false,members:true});
 expect(byName.get('combine:crystal-key')).toMatchObject({inputs:[{id:985,units:1},{id:987,units:1}],tools:[],product:989,level:1,xp:false,members:true});
 expect(byName.get('decant:super_restore')).toMatchObject({inputs:[{id:3026,units:2}],product:3024,byproducts:[{id:3028,units:1}],level:1,xp:false,members:true});
 expect(byName.get('decant2:magic_potion')).toMatchObject({inputs:[{id:3044,units:2}],product:3040,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('decant31:zamorak_potion')).toMatchObject({inputs:[{id:189,units:1},{id:193,units:1}],product:2450,byproducts:[{id:229,units:1}],level:1,xp:false,members:true});
 expect(byName.get('decant:restore_potion')).toMatchObject({inputs:[{id:127,units:2}],product:2430,byproducts:[{id:129,units:1}],level:1,xp:false,members:true});
});

test('decant production pairs two slots of the same potion and deposits product plus remainder',async()=>{
 const r=inventoryRecipes().find(x=>x.name==='decant:prayer_restore')!;
 const pack:{id:number;count:number;slot:number;name:string}[]=[];
 const bank=new Map([[139,2]]);
 let bankOpen=false,generation=0;
 const bankItems=()=>[...bank.entries()].filter(([,c])=>c>0).map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const s:any={name:'Owned',tick:()=>0,ended:new Promise(()=>{}),onTick:()=>()=>{},
  sdk:{getInventory:()=>pack,getSkill:()=>({level:99}),getSkillXp:()=>0,getDialog:()=>({isOpen:false}),
   getState:()=>({player:{lifeId:1,respawnCount:0},inventory:pack,bank:{isOpen:bankOpen,items:bankItems()},interface:{isOpen:false},dialog:{isOpen:false}}),
   sendUseItemOnItem:async(a:number,b:number)=>{
    expect(a).not.toBe(b);
    const s1=pack.find(p=>p.slot===a)!,s2=pack.find(p=>p.slot===b)!;
    expect([s1.id,s2.id]).toEqual([139,139]);
    s1.id=2434;s1.name='item-2434';s2.id=141;s2.name='item-141';
    return{success:true};
   }},
  bankObservation:()=>({generation,items:bankItems()}),
  bot:{openBank:async()=>{bankOpen=true;generation++;return{success:true};},closeBank:async()=>{bankOpen=false;return{success:true};},
   withdrawItem:async(item:{id:number},n:number)=>{const held=bank.get(item.id)??0;expect(held).toBeGreaterThanOrEqual(n);bank.set(item.id,held-n);for(let i=0;i<n;i++)pack.push({id:item.id,count:1,slot:pack.length,name:'item-'+item.id});generation++;return{success:true};},
   depositItem:async(item:{id:number})=>{const idx=pack.findIndex(p=>p.id===item.id);if(idx>=0){bank.set(item.id,(bank.get(item.id)??0)+pack[idx]!.count);pack.splice(idx,1);}generation++;return{success:true};}},
  direct:async()=>({success:true})};
 const out=await runInventoryBank(s,r,{maximum:1,cap:20,maxAttempts:1,members:true});
 expect(out.ok).toBe(true);
 expect(bank.get(2434)).toBe(1);
 expect(bank.get(141)).toBe(1);
 expect(bank.get(139)).toBe(0);
});

test('CLI KEY=VALUE args parse production options, preserve pure-env defaults, and reject unsupported args',()=>{
 const cli=parseProductionCli(['bun','scripts/microbot-production.ts','BoneToPick','strip:swamp-toad','MAX_MAKE=2','CAP=1500','MEMBERS=1','ORDER_MODE=best-effort']);
 expect(cli.account).toBe('BoneToPick');
 expect(cli.recipe.name).toBe('strip:swamp-toad');
 expect(cli).toMatchObject({maximum:2,cap:1500,maxAttempts:2,members:true,partial:true,reserve:0,inputReserves:undefined});

 const envOnly=parseProductionCli(['bun','scripts/microbot-production.ts','Actor','cut-sapphire'],{MAX_MAKE:'10',CAP:'900',MAX_ATTEMPTS:'12',RAW_RESERVE:'1',INPUT_RESERVES:'{"1623":0}',MEMBERS:'1',ORDER_MODE:'best-effort'});
 expect(envOnly.recipe.name).toBe('cut-sapphire');
 expect(envOnly).toMatchObject({maximum:10,cap:900,maxAttempts:12,reserve:1,inputReserves:{1623:0},members:true,partial:true});

 const overridden=parseProductionCli(['bun','scripts/microbot-production.ts','Actor','strip:swamp-toad','MAX_MAKE=4','MEMBERS=0','ORDER_MODE=exact'],{MAX_MAKE:'2',MEMBERS:'1',ORDER_MODE:'best-effort'});
 expect(overridden).toMatchObject({maximum:4,cap:500,maxAttempts:4,members:false,partial:false});

 expect(()=>parseProductionCli(['bun','scripts/microbot-production.ts','Actor','strip:swamp-toad','UNKNOWN_KEY=1'])).toThrow('unsupported production cli argument');
 expect(()=>parseProductionCli(['bun','scripts/microbot-production.ts','Actor','strip:swamp-toad','bare-token'])).toThrow('unsupported production cli argument');
});

// The supervisor reruns a whole chain after a later step fails: with the stock target, a production
// step of the rerun makes only what the bank lacks. A stop in the middle of an order leaves its outputs in the pack:
// the next entry banks them, and the order makes only the rest.
type OrderCase={banked?:number;held?:number;units?:number;order:Omit<Parameters<typeof runInventoryBank>[2],'cap'>};
for(const [label,o,made,uses] of ([
 ['a banked product that meets the stock target makes nothing',{banked:7,order:{maximum:7,productTarget:1}},0,0],
 ['a partly banked product makes only the rest',{banked:2,order:{maximum:7,productTarget:5}},3,3],
 ['the product in the pack counts for the stock target',{banked:2,held:2,order:{maximum:7,productTarget:5}},1,1],
 ['the product in the pack counts for an exact order',{held:2,order:{maximum:5}},5,3],
 ['an exact order with all its product in the pack makes nothing',{held:5,order:{maximum:5}},5,0],
 ['a best-effort order with product in the pack and no input left ends ok',{held:2,units:0,order:{maximum:5,partial:true}},2,0],
] as [string,OrderCase,number,number][]))test('order totals: '+label,async()=>{
 const r=inventoryRecipes().find(r=>r.name==='pie-shell')!,banked=o.banked??0,held=o.held??0;
 let pack:{id:number;slot:number;name:string;count:number}[]=held?[{id:r.product,count:held,slot:0,name:'item-'+r.product}]:[],generation=1,tick=0,bankOpen=false,withdrawals=0,used=0;const callbacks=new Set<()=>void>();
 const stock=new Map([...r.inputs.map(i=>[i.id,i.units*(o.units??10)] as [number,number]),...r.tools.map(id=>[id,1] as [number,number]),[r.product,banked] as [number,number]]);
 const bankItems=()=>[...stock].filter(([,count])=>count>0).map(([id,count],slot)=>({id,count,slot,name:'item-'+id}));
 const add=(id:number,n:number)=>{const p=pack.find(i=>i.id===id);if(p)p.count+=n;else pack.push({id,count:n,slot:pack.length,name:'item-'+id});};
 const effect=()=>{tick++;used++;for(const i of r.inputs)add(i.id,-i.units);add(r.product,r.productUnits??1);};
 const s={name:'fixture',tick:()=>tick,ended:new Promise(()=>{}),onTick:(f:()=>void)=>{callbacks.add(f);return()=>callbacks.delete(f);},
  sdk:{getInventory:()=>pack.filter(i=>i.count>0),getSkill:()=>({level:99}),getSkillXp:()=>100+tick,getDialog:()=>({isOpen:false}),
   getState:()=>({player:{lifeId:1},inventory:pack.filter(i=>i.count>0),bank:{isOpen:bankOpen,noteMode:false,items:bankItems()},interface:{isOpen:false}}),
   sendUseItemOnItem:async()=>{effect();return{success:true};},sendUseItem:async()=>{effect();return{success:true};},sendClickComponent:async()=>{effect();return{success:true};}},
  bankObservation:()=>({generation,items:bankItems().map(({slot,...i})=>i)}),
  bot:{openBank:async()=>{bankOpen=true;generation++;return{success:true};},closeBank:async()=>{bankOpen=false;},
   withdrawItem:async(t:{id:number},n:number)=>{withdrawals++;stock.set(t.id,stock.get(t.id)!-n);add(t.id,n);generation++;return{success:true};},
   depositItem:async(item:{id:number})=>{const p=pack.find(i=>i.id===item.id)!;stock.set(p.id,(stock.get(p.id)??0)+p.count);p.count=0;generation++;return{success:true};}},
  direct:async()=>({success:true})};
 const timer=setInterval(()=>{tick++;for(const f of callbacks)f();},1);
 const result=await runInventoryBank(s as any,r,{...o.order,cap:400}).finally(()=>clearInterval(timer));
 expect(result).toMatchObject({ok:true,made,banked:made,losses:0,failure:'-'});
 expect(used).toBe(uses);
 expect(stock.get(r.product)).toBe(banked+held+uses);
 if(uses===0)expect(withdrawals).toBe(0);
});

// A planner unlock trains a skill to the level that its next step needs. Each identified herb here
// gives one level; the run starts at level 10.
function levelIo(r:ReturnType<typeof inventoryRecipes>[number],stock:{n:number}){
 let t=0,level=10,prepares=0;let items:Record<number,number>={};
 const io:ProductionIO={tick:()=>t,stopped:()=>false,level:()=>level,read:()=>({items:{...items},xp:level}),
  prepare:async()=>{prepares++;if(stock.n<1)return 'spent';stock.n--;items=Object.fromEntries(r.inputs.map(i=>[i.id,i.units]));return true;},
  use:async()=>{t++;level++;items={[r.product]:1};},wait:async()=>{},
  deposit:async()=>{items={};return 1;},close:async()=>{}};
 return {io,prepares:()=>prepares,setLevel:(n:number)=>{level=n;}};
}
test('identify and brew XP come from the server herb data in tenths',()=>{
 expect(inventoryRecipeExp('identify:marentill')).toBe(38);
 expect(inventoryRecipeExp('identify:kwuarm')).toBe(113);
 expect(inventoryRecipeExp('brew:3dose1attack')).toBe(250);
 expect(inventoryRecipeExp('brew:unf_guam_potion')).toBeUndefined();
});
test('a target level ends the run at the level, and a run that starts at the level makes nothing',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='identify:marentill')!;
 const stock={n:9},a=levelIo(r,stock);
 expect(await runInventoryProduction(a.io,r,{maximum:5,cap:50,maxAttempts:5,targetLevel:12})).toMatchObject({ok:true,made:2,banked:2,failure:'-'});
 expect(stock.n).toBe(7);
 // A chain rerun after a later step fails starts at the level, so the unlock passes with nothing made.
 const b=levelIo(r,stock);b.setLevel(12);
 expect(await runInventoryProduction(b.io,r,{maximum:5,cap:50,maxAttempts:5,targetLevel:12,levelOrder:true})).toMatchObject({ok:true,made:0,attempts:0,failure:'-'});
 expect(b.prepares()).toBe(0);
 expect(stock.n).toBe(7);
});
test('a level order fails below its level when the inputs end or the limit is made; other orders keep the count rule',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='identify:marentill')!;
 expect(await runInventoryProduction(levelIo(r,{n:1}).io,r,{maximum:5,cap:50,maxAttempts:5,targetLevel:13,levelOrder:true})).toMatchObject({ok:false,made:1,banked:1,failure:'Error: production inputs ended below target level'});
 expect(await runInventoryProduction(levelIo(r,{n:0}).io,r,{maximum:5,cap:50,maxAttempts:5,targetLevel:13,levelOrder:true})).toMatchObject({ok:false,made:0,failure:'Error: production inputs ended below target level'});
 expect(await runInventoryProduction(levelIo(r,{n:9}).io,r,{maximum:1,cap:50,maxAttempts:1,targetLevel:13,levelOrder:true})).toMatchObject({ok:false,made:1,failure:'Error: production target level unreached'});
 expect(await runInventoryProduction(levelIo(r,{n:9}).io,r,{maximum:5,cap:2,maxAttempts:5,targetLevel:13,levelOrder:true})).toMatchObject({ok:false,made:2,failure:'Error: production target level unreached'});
 // A work step that also names a level still ends ok at its count.
 expect(await runInventoryProduction(levelIo(r,{n:9}).io,r,{maximum:1,cap:50,maxAttempts:1,targetLevel:13})).toMatchObject({ok:true,made:1});
 await expect(runInventoryProduction(levelIo(r,{n:9}).io,r,{maximum:1,cap:50,maxAttempts:1,levelOrder:true})).rejects.toThrow('invalid production limits');
});
test('the CLI reads TARGET_LEVEL for the recipe skill and ORDER_MODE=level',()=>{
 const unlock=parseProductionCli(['bun','scripts/aio-skiller.ts','Actor','identify:marentill','MAX_MAKE=390','CAP=4000','ORDER_MODE=level'],{TARGET_LEVEL:'54',TRAIN_SKILL:'Herblore'});
 expect(unlock).toMatchObject({maximum:390,cap:4000,targetLevel:54,levelOrder:true,partial:false});
 expect(parseProductionCli(['bun','scripts/aio-skiller.ts','Actor','identify:marentill'],{TARGET_LEVEL:'54',TRAIN_SKILL:'herblore'})).toMatchObject({targetLevel:54,levelOrder:false});
 // A level of another skill does not stop a Herblore recipe.
 expect(parseProductionCli(['bun','scripts/aio-skiller.ts','Actor','identify:marentill'],{TARGET_LEVEL:'54',TRAIN_SKILL:'Crafting'}).targetLevel).toBeUndefined();
 expect(()=>parseProductionCli(['bun','scripts/aio-skiller.ts','Actor','identify:marentill','ORDER_MODE=level'])).toThrow('invalid production limits');
 expect(()=>parseProductionCli(['bun','scripts/aio-skiller.ts','Actor','identify:marentill','TARGET_LEVEL=100'])).toThrow('invalid production limits');
});
test('SDK adapter: a run at its target level passes with no bank access, even with the product in the pack',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='identify:marentill')!;let opens=0;
 const pack=[{id:r.product,count:1,slot:0,name:'Marrentill'}];
 const s:any={name:'fixture',tick:()=>0,ended:new Promise(()=>{}),onTick:()=>()=>{},
  sdk:{getInventory:()=>pack,getSkill:()=>({level:54}),getSkillXp:()=>43354,getDialog:()=>({isOpen:false}),getState:()=>({player:{lifeId:1},inventory:pack,bank:{isOpen:false,items:[]},interface:{isOpen:false}})},
  bankObservation:()=>({generation:1,items:[]}),bot:{openBank:async()=>{opens++;return{success:true};},closeBank:async()=>{}},direct:async()=>({success:true})};
 expect(await runInventoryBank(s,r,{maximum:390,cap:4000,members:true,targetLevel:54,levelOrder:true})).toMatchObject({ok:true,made:0,attempts:0,failure:'-'});
 expect(opens).toBe(0);
});
test('SDK adapter: unequips a worn required input such as Dragon dagger (1215) before failing insufficient bank inputs',async()=>{
 const r=inventoryRecipes().find(r=>r.name==='poison:dragon-dagger')!;
 for(const directBurst of [true,false]){
 let tick=0;const listeners=new Set<()=>void>();
 const timer=setInterval(()=>{tick++;for(const cb of [...listeners])cb();},1);
 const inv:any[]=[],bank:any[]=[{id:187,name:'Weapon poison',count:1,slot:0}];
 const eq:any[]=[{id:1215,name:'Dragon dagger',count:1,slot:3}];
 let bankOpen=false,unequipped=0,madeCalled=0,gen=0;
 const s:any={name:'WornInput',directBurst,tick:()=>tick,ended:new Promise(()=>{}),onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},
  sdk:{
   getInventory:()=>inv.filter(i=>i.count>0),
   getEquipment:()=>eq,
   getSkill:()=>({level:99}),
   getSkillXp:()=>0,
   getDialog:()=>({isOpen:false}),
   getState:()=>({player:{lifeId:1},inventory:inv.filter(i=>i.count>0),equipment:eq,bank:{isOpen:bankOpen,noteMode:false,items:bank.map((b,slot)=>({...b,slot}))},interface:{isOpen:bankOpen}}),
   sendUseItemOnItem:async()=>{
    madeCalled++;
    inv.splice(inv.findIndex(i=>i.id===1215),1);
    inv.splice(inv.findIndex(i=>i.id===187),1);
    inv.push({id:1231,name:'Dragon dagger(p)',count:1,slot:0});
    inv.push({id:229,name:'Vial',count:1,slot:1});
    return{success:true};
   },
  },
  bankObservation:()=>({generation:gen,items:bank.filter(b=>b.count>0).map(({id,name,count})=>({id,name,count}))}),
  bot:{
   openBank:async()=>{bankOpen=true;gen++;return{success:true};},
   closeBank:async()=>{bankOpen=false;return{success:true};},
   unequipItem:async(item:any)=>{
    unequipped++;
    const idx=eq.findIndex(e=>e.id===item.id);
    if(idx>=0){const [removed]=eq.splice(idx,1);inv.push({...removed,slot:inv.length});}
    return{success:true};
   },
   withdrawItem:async(target:{id:number},n:number)=>{
    const row=bank.find(i=>i.id===target.id)!;
    row.count-=n;
    inv.push({id:row.id,name:row.name,count:n,slot:inv.length});
    gen++;
    return{success:true};
   },
   depositItem:async(row:any)=>{
    const idx=inv.findIndex(i=>i.id===row.id);
    if(idx>=0){const [rem]=inv.splice(idx,1);const existing=bank.find(b=>b.id===rem.id);if(existing)existing.count+=rem.count;else bank.push({id:rem.id,name:rem.name,count:rem.count,slot:bank.length});gen++;}
    return{success:true};
   },
  },
  direct:async(act:any)=>{
   if(act?.type==='useItemOnItem'){
    madeCalled++;
    inv.splice(inv.findIndex(i=>i.id===1215),1);
    inv.splice(inv.findIndex(i=>i.id===187),1);
    inv.push({id:1231,name:'Dragon dagger(p)',count:1,slot:0});
    inv.push({id:229,name:'Vial',count:1,slot:1});
   }else if(act?.type==='bankDeposit'){
    const idx=inv.findIndex(i=>i.slot===act.slot);
    if(idx>=0){const [rem]=inv.splice(idx,1);const existing=bank.find(b=>b.id===rem.id);if(existing)existing.count+=rem.count;else bank.push({id:rem.id,name:rem.name,count:rem.count,slot:bank.length});gen++;}
   }else if(act?.type==='bankWithdraw'){
    const row=bank[act.slot];
    if(row&&row.count>0){const amt=Math.min(row.count,act.amount??1);row.count-=amt;inv.push({id:row.id,name:row.name,count:amt,slot:inv.length});gen++;}
   }
   return{success:true};
  },
 };
 try{
  const res=await runInventoryBank(s,r,{maximum:1,cap:100,members:true});
  expect(unequipped).toBe(1);
  expect(madeCalled).toBe(1);
  expect(res).toMatchObject({ok:true,made:1,banked:1});
 }finally{clearInterval(timer);}
 }
});

/** A bank with willow logs for the cut-bow menu, on a direct channel. `held` is the pack that a stop left. */
const cutBowBank=(bankLogs:number,held:readonly {id:number;name:string;n:number}[]=[])=>{
 let tick=0,bankOpen=false,gen=0,xp=50000;
 const cbs=new Set<()=>void>();
 const inv:{id:number;name:string;count:number;slot:number}[]=held.flatMap(h=>Array.from({length:h.n},()=>({id:h.id,name:h.name,count:1}))).map((i,slot)=>({...i,slot}));
 const bank:{id:number;name:string;count:number;slot:number}[]=[
  ...(inv.some(i=>i.id===946)?[]:[{id:946,name:'Knife',count:1}]),
  {id:1519,name:'Willow logs',count:bankLogs},
 ].map((i,slot)=>({...i,slot}));
 const packets:string[]=[];
 let opHeldUWhileBankOpen=0,pendingCut=0,menuOpen=false;
 const tickEvents=new Map<number,number>();
 const recordEvent=(label:string)=>{
  packets.push(label);
  tickEvents.set(tick,(tickEvents.get(tick)??0)+1);
 };
 const client={
  writeOpcode:(op:number)=>{
   if(op===234){recordEvent('moveClose');bankOpen=false;}
   else if(op===200){
    recordEvent('writeHeldUse');
    if(bankOpen){opHeldUWhileBankOpen++;return;}
    menuOpen=true;
   }else if(op===180){
    recordEvent('count');
    if(menuOpen){pendingCut=inv.filter(i=>i.id===1519).length;menuOpen=false;}
   }
  },
  out:{p1:()=>{},p2:()=>{},p4:()=>{}},
  flush:()=>{},
 };
 const timer=setInterval(()=>{
  tick++;
  if(pendingCut>0){
   const idx=inv.findIndex(i=>i.id===1519);
   if(idx>=0){inv[idx]={id:58,name:'Willow longbow (u)',count:1,slot:inv[idx]!.slot};xp+=1037;pendingCut--;}
   else pendingCut=0;
  }
  for(const cb of cbs)cb();
 },1);
 const s:any={
  name:'Owned',
  tick:()=>tick,
  ended:new Promise(()=>{}),
  onTick:(cb:()=>void)=>{cbs.add(cb);return()=>cbs.delete(cb);},
  client,
  bankObservation:()=>({generation:gen,items:bank}),
  sdk:{
   getInventory:()=>inv,
   getSkill:()=>({level:50}),
   getSkillXp:()=>xp,
   getDialog:()=>({isOpen:false}),
   getState:()=>({player:{lifeId:1,respawnCount:0,worldX:2945,worldZ:3368,level:0},inventory:inv,bank:{isOpen:bankOpen,items:bank},interface:{isOpen:bankOpen}}),
  },
  bot:{
   openBank:async()=>{bankOpen=true;gen++;return{success:true};},
   closeBank:async()=>{bankOpen=false;return{success:true};},
   depositItem:async()=>({success:true}),
  },
  direct:async(act:any)=>{
   if(act?.type==='bankDeposit'){
    recordEvent('bankDeposit');
    const keep=inv.filter(i=>i.slot!==act.slot&&i.id!==inv.find(x=>x.slot===act.slot)?.id);
    const dep=inv.filter(i=>!keep.includes(i));
    inv.length=0;inv.push(...keep);
    for(const d of dep){const ex=bank.find(b=>b.id===d.id);if(ex)ex.count+=d.count;else bank.push({id:d.id,name:d.name,count:d.count,slot:bank.length});}
    gen++;
   }else if(act?.type==='bankWithdraw'){
    recordEvent('bankWithdraw');
    const row=bank[act.slot];
    if(row&&row.count>0){
     const free=28-inv.length;
     const amt=act.amount===-1?Math.min(row.count,free):Math.min(row.count,act.amount,free);
     row.count-=amt;
     for(let k=0;k<amt;k++){
      const used=new Set(inv.map(i=>i.slot));
      let slot=0;while(used.has(slot))slot++;
      inv.push({id:row.id,name:row.name,count:1,slot});
     }
     gen++;
    }
   }else if(act?.type==='useItemOnItem'){
    recordEvent('useItemOnItem');
    if(bankOpen){opHeldUWhileBankOpen++;return{success:true};}
    menuOpen=true;
   }else if(act?.type==='clickComponent'){
    recordEvent('clickComponent');
    if(menuOpen&&act.componentId!==8875){pendingCut=inv.filter(i=>i.id===1519).length;menuOpen=false;}
   }else if(act?.type==='closeModal'){
    recordEvent('closeModal');
    bankOpen=false;
   }
   return{success:true};
  },
 };
 return{s,inv,packets,tickEvents,opHeldUWhileBankOpen:()=>opHeldUWhileBankOpen,banked:(id:number)=>bank.find(b=>b.id===id)?.count??0,end:()=>clearInterval(timer)};
};
const CUT_WILLOW_LONGBOW='cut-bow:unstrung_willow_longbow';
test('cut-bow menu production closes bank via MOVE_GAMECLICK before OpHeldU (Rev 289 ModalState.SIDE)',async()=>{
 const r=inventoryRecipes().find(x=>x.name===CUT_WILLOW_LONGBOW)!,f=cutBowBank(28);
 try{
  const res=await runInventoryBank(f.s,r,{maximum:28,cap:200,members:true,allowEmpty:true});
  expect(res).toMatchObject({ok:true,made:28,banked:28});
  expect(f.opHeldUWhileBankOpen()).toBe(0);
  expect(f.packets.filter(p=>p==='moveClose').length).toBeGreaterThanOrEqual(2);
  expect(Math.max(...f.tickEvents.values())).toBeLessThanOrEqual(5);
 }finally{f.end();}
});
// The stop of the row fletch-banked-willows at 50%: knife, cut bows and uncut logs in the pack, more logs in the bank.
test('cut-bow menu production after a stop banks the bows in the pack, cuts the logs in the pack, then the bank',async()=>{
 const r=inventoryRecipes().find(x=>x.name===CUT_WILLOW_LONGBOW)!;
 const f=cutBowBank(11,[{id:946,name:'Knife',n:1},{id:58,name:'Willow longbow (u)',n:10},{id:1519,name:'Willow logs',n:17}]);
 try{
  const res=await runInventoryBank(f.s,r,{maximum:10000,cap:400,members:true,partial:true,allowEmpty:true});
  expect(res).toMatchObject({ok:true,made:38,banked:38,losses:0,failure:'-'});
  expect(f.banked(58)).toBe(38);
  expect(f.banked(1519)).toBe(0);
  expect(f.inv.map(i=>i.id)).toEqual([946]);
 }finally{f.end();}
});
