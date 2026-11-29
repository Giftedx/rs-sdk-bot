import {test,expect} from 'bun:test';
import {ammoOrderChecks,headlessOrderChecks,plannedEntryChecks,PLANNED_ENTRY,PLANNED_BANK,selectAmmoProofEndpoints,ammoProofAccountEnv,startAmmoProofStack,ammoChildConfiguration,ammoRegistrationArgs} from '../src/ammo-order-proof';
import type {openBot} from '../../core/src/bot';

test('generated registration supplies supported session-check metadata only after both owned endpoints match',async()=>{
 const name='fixture',p=selectAmmoProofEndpoints(()=>true,()=>0),session={name};
 const registration=ammoRegistrationArgs(name,p);
 // Run the generated body with local dependencies. No client or account is opened.
 const execute=new Function('readFileSync','openBot','waitTicks','finish',`return (async()=>{${registration[1]!.replace(/^import .*;\r?$/gm,'')}})();`);
 const opened:{name:string;options:Parameters<typeof openBot>[1]}[]=[],waits:unknown[]=[],finishes:unknown[]=[];
 const run=(profile:string)=>execute(()=>profile,async(account:string,options:Parameters<typeof openBot>[1])=>{
  opened.push({name:account,options});return session;
 },async(s:unknown,ticks:number)=>{waits.push([s,ticks]);},async(...args:unknown[])=>{finishes.push(args);});
 const profile=`SERVER=${p.server}\r\nGATEWAY_URL=${p.gateway}\r\n`;
 await run(profile);
 expect(opened).toHaveLength(1);expect(opened[0]!.name).toBe(name);
 const record=opened[0]!.options?.record;
 expect(record).toMatchObject({script:'scripts/session-check.ts',argv:[name]});
 expect(waits).toEqual([[session,3]]);expect(finishes).toEqual([[[session],true,'practice ownership registered']]);
 for(const invalid of [profile.replace(p.server,'localhost:8888'),profile.replace(p.gateway,'ws://localhost:7780')])
  await expect(run(invalid)).rejects.toThrow('owned practice account required');
 expect(opened).toHaveLength(1);expect(waits).toHaveLength(1);expect(finishes).toHaveLength(1);
});

test('owned ammo endpoints reach the stack, new profiles, registration and every worker child',async()=>{
 const checked:number[]=[],samples=[0,0.01];
 const p=selectAmmoProofEndpoints(port=>{checked.push(port);return port!==20003;},()=>samples.shift()!);
 expect(checked).toEqual([20000,20001,20002,20003,20200,20201,20202,20203]);
 expect(p.ports).toEqual({engine:20200,gateway:20201,management:20202,tcp:20203});
 expect(p.instance).toMatch(/^ammo-[a-z0-9-]{1,25}$/);
 const original='SERVER=localhost:8888\r\nGATEWAY_URL=ws://localhost:7780\r\nPASSWORD=fixture\r\n';
 const configured=ammoProofAccountEnv(original,p);
 expect(configured).toContain(`SERVER=${p.server}\r\n`);
 expect(configured).toContain(`GATEWAY_URL=${p.gateway}\r\n`);
 expect(configured).toContain('PASSWORD=fixture\r\n');
 expect(()=>ammoProofAccountEnv(original.replace('localhost:8888','rs-sdk-demo.fly.dev'),p)).toThrow('new practice account required');
 const previous=Object.fromEntries(Object.keys(p.env).map(k=>[k,process.env[k]]));
 let stops=0;
 const owned={logs:{engine:'',gateway:''},stop:async()=>{stops++;}};
 const stack=await startAmmoProofStack(p,async opts=>{
  expect(opts).toMatchObject({
   ports:{engine:p.ports.engine,gateway:p.ports.gateway},
   instance:p.instance,
   tickMs:150,
   xpRate:25,
   readyTimeoutMs:60000,
   gateway:false,
   engineEnv:{
    WEB_MANAGEMENT_PORT:p.env.WEB_MANAGEMENT_PORT,
    NODE_PORT:p.env.NODE_PORT,
    GE_DATABASE:p.env.GE_DATABASE,
    BUILD_LIVE_RELOAD:'false',
    BUILD_STARTUP:'false',
   },
  });
  expect(Object.fromEntries(Object.keys(p.env).map(k=>[k,process.env[k]]))).toEqual(previous);
  return owned;
 });
 expect(stack.logs).toEqual(owned.logs);await stack.stop();expect(stops).toBe(1);
 expect(Object.fromEntries(Object.keys(p.env).map(k=>[k,process.env[k]]))).toEqual(previous);
 await expect(startAmmoProofStack(p,async()=>{throw Error('startup refused');})).rejects.toThrow('startup refused');
 expect(Object.fromEntries(Object.keys(p.env).map(k=>[k,process.env[k]]))).toEqual(previous);
 const registration=ammoRegistrationArgs('fixture',p);
 expect(registration[0]).toBe('--eval');
 expect(registration[1]).toContain(JSON.stringify(`SERVER=${p.server}`));
 expect(registration[1]).toContain(JSON.stringify(`GATEWAY_URL=${p.gateway}`));
 expect(registration[1]).toContain('openBot(');
 expect(registration[1]).toContain('finish([session]');
 for(const args of [registration,['scripts/handoff-inputs.ts','donor','receiver','90:Iron arrowtips'],['scripts/aio-skiller.ts','fixture','artisan','fletching','arrows','400','iron'],['scripts/handoff-inputs.ts','fixture','--headless-order','135','14']]){
  const child=ammoChildConfiguration(args,{CAP:'1600'},p,{GATEWAY_URL:'ws://localhost:7780',WEB_MANAGEMENT_PORT:'8898',NODE_PORT:'43594'});
  expect(child.cmd).toEqual(['bun',...args]);
  expect(child.env).toMatchObject({...p.env,GATEWAY_URL:p.gateway,DEMO_OK:'',RANDOM_EVENTS:'0',CAP:'1600'});
  expect(child.env.GE_DATABASE!.replace(/\\/g,'/')).toEndWith(`/.practice/sim/market/market-${p.instance}.sqlite`);
  expect(child.windowsHide).toBe(true);
 }
 expect(()=>selectAmmoProofEndpoints(()=>false,()=>0)).toThrow('owned practice ports unavailable');
});

test('proof children disable loot even when inherited and caller environments enable it',()=>{
 const p=selectAmmoProofEndpoints(()=>true,()=>0),inherited={LOOT_WATCH:'1'},env={LOOT_WATCH:'1',CAP:'1600'};
 const child=ammoChildConfiguration(['scripts/handoff-inputs.ts','donor','receiver','100:Lobster'],env,p,inherited);
 expect(child.env.LOOT_WATCH).toBe('0');
 expect(inherited).toEqual({LOOT_WATCH:'1'});
 expect(env).toEqual({LOOT_WATCH:'1',CAP:'1600'});
});

test('ammo acceptance rejects missing product, lost reserve and absent XP',()=>{
    const save=(bank:{id:number;count:number}[],xp=0)=>({inventories:{93:[],94:[],95:bank.map((item,slot)=>({...item,slot}))},skills:Array.from({length:21},(_,i)=>({index:i,level:i===3?15:1,xp:i===9?xp:0,rawExperience:0})),position:{x:3253,z:3421,level:0},version:9,vars:{}});
    const before=[save([{id:40,count:90},{id:39,count:16}]),save([{id:53,count:390}])];
    const donor=save([{id:39,count:16}]),received=save([{id:53,count:390},{id:40,count:90}]),final=save([{id:53,count:300},{id:884,count:90}],10);
    const input={before,donor,received,final,receipt:{state:'settled',expected:[{id:40,count:90}]},transfer:{code:0,log:'HANDOFF_RESULT {"ok":true\nLOGOUT logged-out\nLOGOUT logged-out'},craft:{code:0,log:'LOGOUT logged-out'},repeat:{code:1,log:'already settled'}};
    expect(Object.values(ammoOrderChecks(input)).every(Boolean)).toBe(true);
    const emptyEquipmentOmitted={...before[0]!,inventories:{93:[],95:before[0]!.inventories[95]}};
    expect(ammoOrderChecks({...input,before:[emptyEquipmentOmitted,before[1]!]}).pack).toBe(true);
    for(const bad of [save([{id:53,count:300}],10),save([{id:53,count:299},{id:884,count:90}],10),save([{id:53,count:300},{id:884,count:90}])])
        expect(Object.values(ammoOrderChecks({...input,final:bad})).every(Boolean)).toBe(false);
    expect(ammoOrderChecks({...input,repeat:{code:1,log:'already settled\nSTART 1 2 0'}}).restart).toBe(false);
});

test('owned headless saved-state gate rejects asset loss, old output, no XP and unclear refusal/logout',()=>{
 const save=(bank:{id:number;count:number}[],xp=0)=>({inventories:{93:[],94:[],95:bank.map((item,slot)=>({...item,slot}))},skills:Array.from({length:21},(_,i)=>({index:i,level:i===3?69:1,xp:i===9?xp:0,rawExperience:0})),position:{x:3185,z:3436,level:0},version:9,vars:{}});
 const before=save([{id:1511,count:15},{id:52,count:35},{id:314,count:5705},{id:53,count:300},{id:946,count:1},{id:995,count:331135}]);
 const final=save([{id:1511,count:1},{id:52,count:110},{id:314,count:5570},{id:53,count:435},{id:946,count:1},{id:995,count:331135}],200);
 const production={code:0,log:'HANDOFF_RESULT {"ok":true\nLOGOUT logged-out'},refusal={code:1,log:'missing owned inputs\nLOGOUT logged-out'};
 expect(Object.values(headlessOrderChecks(before,final,final,production,refusal)).every(Boolean)).toBe(true);
 for(const id of [1511,52,314,53,946,995]){
  const lost=save(final.inventories[95].map(i=>({...i,count:i.count-(i.id===id?1:0)})),200);
  expect(Object.values(headlessOrderChecks(before,lost,lost,production,refusal)).every(Boolean)).toBe(false);
 }
 expect(headlessOrderChecks(before,{...final,skills:before.skills},final,production,refusal).headlessXp).toBe(false);
 expect(headlessOrderChecks(before,final,final,production,{code:1,log:'missing owned inputs'}).headlessLogout).toBe(false);
 expect(headlessOrderChecks(before,final,final,production,{...refusal,log:refusal.log+'\nSHAFT_BANK {}'}).refusal).toBe(false);
});

test('planned eastbound entry gate rejects wrong entry, missing approach, lost assets, fares, unclear duplicate and no logout',()=>{
 expect(PLANNED_ENTRY).toEqual({x:3029,z:3217,level:0});
 expect(PLANNED_BANK).toEqual({x:3185,z:3436,level:0});
 const save=(pack:{id:number;count:number}[],bank:{id:number;count:number}[],x=PLANNED_BANK.x,z=PLANNED_BANK.z)=>({inventories:{93:pack.map((item,slot)=>({...item,slot})),94:[],95:bank.map((item,slot)=>({...item,slot}))},skills:[],position:{x,z,level:0},version:9,vars:{}}) as any;
 const donorPack=[{id:379,count:1},{id:379,count:1},{id:231,count:1}];
 const before=[save([...donorPack,{id:995,count:100}],[{id:379,count:173},{id:995,count:19885}],PLANNED_ENTRY.x,PLANNED_ENTRY.z),save([{id:1891,count:3}],[{id:995,count:175}],PLANNED_ENTRY.x,PLANNED_ENTRY.z)];
 const final=[save([...donorPack,{id:995,count:100}],[{id:379,count:73},{id:995,count:19885}]),save([{id:1891,count:3}],[{id:995,count:175},{id:379,count:100}])];
 const input={before,final,names:['pdon','prec'],receipt:{state:'settled',expected:[{id:379,count:100}]},
  planned:{code:0,log:'HANDOFF_APPROACH {"account":"pdon"\nHANDOFF_APPROACH {"account":"prec"\nHANDOFF_RESULT {"ok":true\nLOGOUT logged-out\nLOGOUT logged-out'},
  repeat:{code:1,log:'already settled'}};
 expect(Object.values(plannedEntryChecks(input)).every(Boolean)).toBe(true);
 for(const i of [0,1])for(const position of [{x:3028,z:3221,level:0},{x:2662,z:3305,level:0},{...PLANNED_ENTRY,level:1}])
  expect(plannedEntryChecks({...input,before:before.map((s,j)=>i===j?{...s,position}:s)}).plannedEntry).toBe(false);
 expect(plannedEntryChecks({...input,planned:{...input.planned,log:input.planned.log.replace('"prec"','"other"')}}).plannedTransfer).toBe(false);
 const overpaid=save([...donorPack,{id:995,count:99}],[{id:379,count:73},{id:995,count:19885}]);
 expect(plannedEntryChecks({...input,final:[overpaid,final[1]!]}).plannedAssets).toBe(false);
 const spentFood=save([{id:231,count:1},{id:995,count:100}],[{id:379,count:75},{id:995,count:19885}]);
 expect(plannedEntryChecks({...input,final:[spentFood,final[1]!]}).plannedPreHeld).toBe(false);
 expect(plannedEntryChecks({...input,final:[final[0]!,save([{id:1891,count:3}],[{id:995,count:175},{id:379,count:100}],2615,3332)]}).plannedPosition).toBe(false);
 expect(plannedEntryChecks({...input,final:[final[0]!,save([{id:1891,count:2}],[{id:995,count:175},{id:379,count:100}])]}).plannedAssets).toBe(false);
 expect(plannedEntryChecks({...input,repeat:{code:1,log:'already settled\nSTART 3029 3217 0'}}).plannedRepeat).toBe(false);
 expect(plannedEntryChecks({...input,repeat:{code:1,log:'handoff failed'}}).plannedRepeat).toBe(false);
 expect(plannedEntryChecks({...input,planned:{code:0,log:input.planned.log.replace('LOGOUT logged-out\n','')}}).plannedLogout).toBe(false);
});

test('generated registration reads the profile path that createBot returned',()=>{
 const p=selectAmmoProofEndpoints(()=>true,()=>0),envPath='/proof/.practice/sim/bots/fixture/bot.env';
 const registration=ammoRegistrationArgs('fixture',p,envPath);
 expect(registration[1]).toContain(`readFileSync(${JSON.stringify(envPath)},'utf8')`);
 expect(registration[1]).not.toContain('vendor');
});
