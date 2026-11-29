import {test,expect} from 'bun:test';
import {totals,lines,unrelatedKept,segmentChecks,progressChecks,fallbackChecks,refusalChecks,fixtureChecks,
 FIXTURES,CASES,ADMISSION,magicProofEndpoints,selectMagicProofEndpoints,magicProofAccountEnv,startMagicProofStack,magicChildConfiguration,magicRegistrationArgs,magicSavedEndpoints} from '../src/magic-order-proof';
import {FREE_FLOOR_GB,PRACTICE_STARTUP_GB} from '../../core/src/memory';
import type {readPracticeSave} from '../../../scripts/measure/fleet-player-save';
import {magicXpForLevel} from '../../../scripts/magic-order';

test('owned magic endpoints reach the stack, new profiles, registration and every worker child',async()=>{
 const checked:number[]=[],samples=[0,0.01];
 const p=selectMagicProofEndpoints(port=>{checked.push(port);return port!==20003;},()=>samples.shift()!);
 expect(checked).toEqual([20000,20001,20002,20003,20200,20201,20202,20203]);
 expect(p.ports).toEqual({engine:20200,gateway:20201,management:20202,tcp:20203});
 expect(p.instance).toMatch(/^magic-[a-z0-9-]{1,25}$/);
 const original='SERVER=localhost:8888\r\nGATEWAY_URL=ws://localhost:7780\r\nPASSWORD=fixture\r\n';
 const configured=magicProofAccountEnv(original,p);
 expect(configured).toContain(`SERVER=${p.server}\r\n`);
 expect(configured).toContain(`GATEWAY_URL=${p.gateway}\r\n`);
 expect(configured).toContain('PASSWORD=fixture\r\n');
 expect(()=>magicProofAccountEnv(original.replace('localhost:8888','rs-sdk-demo.fly.dev'),p)).toThrow('new practice account required');
 const previous=Object.fromEntries(Object.keys(p.env).map(k=>[k,process.env[k]]));
 let stops=0;
 const owned={logs:{engine:'',gateway:''},stop:async()=>{stops++;}};
 const stack=await startMagicProofStack(p,async opts=>{
  expect(opts).toMatchObject({
   ports:{engine:p.ports.engine,gateway:p.ports.gateway},
   instance:p.instance,
   tickMs:150,
   xpRate:25,
   readyTimeoutMs:60000,
   gateway:false,
   engineEnv:{
    WEB_MANAGEMENT_PORT:p.env.WEB_MANAGEMENT_PORT,
    ENGINE_MANAGEMENT_URL:p.env.ENGINE_MANAGEMENT_URL,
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
 await expect(startMagicProofStack(p,async()=>{throw Error('startup refused');})).rejects.toThrow('startup refused');
 expect(Object.fromEntries(Object.keys(p.env).map(k=>[k,process.env[k]]))).toEqual(previous);
 const registration=magicRegistrationArgs('fixture',p);
 expect(registration[0]).toBe('--eval');
 expect(registration[1]).toContain(JSON.stringify(`SERVER=${p.server}`));
 expect(registration[1]).toContain(JSON.stringify(`GATEWAY_URL=${p.gateway}`));
 expect(registration[1]).toContain('openBot(');
 // The registration is the mapped observe entry: with no script the progression session ends it as unmapped.
 expect(registration[1]).toContain("record:{script:'scripts/session-check.ts',argv:["+JSON.stringify('fixture')+"]}");
 expect(registration[1]).toContain('finish([session]');
 for(const args of [registration,['scripts/magic-order.ts','fixture']]){
  const child=magicChildConfiguration(args,{TARGET_LEVEL:'37',MAX_CASTS:'5',CAP:'1500'},p,{GATEWAY_URL:'ws://localhost:7780',WEB_MANAGEMENT_PORT:'8898',NODE_PORT:'43594'});
  expect(child.cmd).toEqual(['bun',...args]);
  expect(child.env).toMatchObject({...p.env,GATEWAY_URL:p.gateway,DEMO_OK:'',RANDOM_EVENTS:'0',TARGET_LEVEL:'37',MAX_CASTS:'5',CAP:'1500'});
  expect(child.env.GE_DATABASE!.replace(/\\/g,'/')).toEndWith(`/.practice/sim/market/market-${p.instance}.sqlite`);
  expect(child.windowsHide).toBe(true);
 }
 expect(()=>magicProofEndpoints({...p.ports,tcp:8888},p.instance)).toThrow('owned practice endpoints required');
 expect(()=>magicProofEndpoints({...p.ports,tcp:p.ports.engine},p.instance)).toThrow('owned practice endpoints required');
 expect(()=>selectMagicProofEndpoints(()=>false,()=>0)).toThrow('owned practice ports unavailable');
 const meta={endpoints:{ports:p.ports,instance:p.instance},server:p.server,gateway:p.gateway};
 expect(magicSavedEndpoints(meta)).toEqual(p);
 expect(()=>magicSavedEndpoints({...meta,server:'localhost:8888'})).toThrow('saved owned practice endpoint mismatch');
 expect(()=>magicSavedEndpoints({...meta,gateway:'ws://localhost:7780'})).toThrow('saved owned practice endpoint mismatch');
 expect(()=>magicSavedEndpoints({...meta,endpoints:{...meta.endpoints,ports:{...p.ports,management:8898}}})).toThrow('owned practice endpoints required');
 expect(()=>magicSavedEndpoints({...meta,endpoints:{...meta.endpoints,ports:{...p.ports,tcp:43594}}})).toThrow('owned practice endpoints required');
 expect(()=>magicSavedEndpoints({server:p.server,gateway:p.gateway})).toThrow('owned practice endpoints required');
});

type Save=ReturnType<typeof readPracticeSave>;
type Item={id:number;count:number};
const AIR=556,MIND=558,COINS=995,TROUT=333;
function save(o:{pack?:Item[];bank?:Item[];magic?:{xp:number;level:number};hp?:number;at?:{x:number;z:number}}={}):Save{
 const skills=Array.from({length:21},(_,index)=>({index,rawExperience:0,xp:0,level:1}));
 skills[3]={index:3,rawExperience:11540,xp:1154,level:o.hp??10};
 if(o.magic)skills[6]={index:6,rawExperience:o.magic.xp*10,xp:Math.trunc(o.magic.xp),level:o.magic.level};
 const slots=(list:Item[]=[])=>list.map((i,slot)=>({slot,...i}));
 return{version:9,position:{x:o.at?.x??3253,z:o.at?.z??3420,level:0},skills,vars:{},inventories:{93:slots(o.pack),94:[],95:slots(o.bank)}};
}
const ok={code:0,timedOut:false};
const result=(r:Record<string,unknown>)=>'MAGIC_ORDER_RESULT '+JSON.stringify({ok:true,stop:'target',casts:0,coinsSpent:0,bought:{air:0,mind:0},eats:0,hpMin:9,...r});
const logout='LOGOUT logged-out\nRESULT ok magic-order target';
test('the connected teleport proof reconciles five casts and rejects false landing, costs, target or logout',()=>{
 const f=FIXTURES.varrock,b=save({at:f.position,pack:f.inventory,bank:f.bank,magic:{xp:8125,level:31}});
 const a=save({at:{x:3092,z:3243},pack:[],bank:[...f.inventory,{id:AIR,count:10},{id:COINS,count:14907},{id:1511,count:5}],magic:{xp:13250,level:37}});
 const costs={air:3,mind:0,earth:1,water:0,fire:0,law:1};
 const counts=(n:number)=>({air:25-3*n,mind:0,earth:5-n,water:0,fire:0,law:5-n,xp:8125+1025*n});
 const logs=Array.from({length:5},(_,i)=>'MAGIC_ORDER_CAST '+JSON.stringify({cast:i+1,spell:'lumbridge',costs,before:counts(i),after:counts(i+1),position:{x:3221,z:3218,level:0}}));
 const buy='MAGIC_ORDER_PURCHASE '+JSON.stringify({rune:'Earth rune',requested:1,bought:1,spent:4,
  packBefore:{...counts(0),earth:4,coins:1000},packAfter:{...counts(0),coins:996},coinsAfter:996});
 const r=result({casts:5,coinsSpent:4,bought:{air:0,mind:0},runesUsed:{air:15,mind:0},teleportRunesUsed:{air:15,mind:0,earth:5,water:0,fire:0,law:5},
  teleportRunesBought:{air:0,mind:0,earth:1,water:0,fire:0,law:0}});
 const log=[buy,...logs,r,logout].join('\n'),check=(text=log,end=a)=>progressChecks(b,end,text,ok,37,1000,10000);
 expect(Object.values(check()).every(Boolean)).toBe(true);
 expect(check(log.replace('"x":3221','"x":3185')).observedCasts).toBe(false);
 expect(check(log.replace('"earth":1','"earth":0')).observedCasts).toBe(false);
 expect(check([buy,...logs,logs[4],r,logout].join('\n')).castsExact).toBe(false);
 expect(check(log.replace('"requested":1','"requested":2')).purchaseExact).toBe(false);
 expect(check(log.replace('"bought":1','"bought":2')).purchaseExact).toBe(false);
 expect(check(log.replace('"spent":4','"spent":3')).coinDebit).toBe(false);
 expect(check([...logs,buy,r,logout].join('\n')).purchaseBeforeCasts).toBe(false);
 expect(check([...logs,r,logout].join('\n')).purchaseExact).toBe(false);
 const lostCoin=structuredClone(a);lostCoin.inventories[95]!.find(i=>i.id===COINS)!.count--;
 expect(check(log,lostCoin).coinDebit).toBe(false);
 expect(progressChecks(b,a,log,ok,37,3,10000).budget).toBe(false);
 expect(progressChecks(b,a,log,ok,37,1000,14908).budget).toBe(false);
 expect(check(log.replace('LOGOUT logged-out','LOGOUT timeout')).logout).toBe(false);
 expect(check(log,{...a,skills:b.skills}).level).toBe(false);
 const lost=structuredClone(a);lost.inventories[95]!.find(i=>i.id===AIR)!.count--;
 expect(check(log,lost).runeDebitMatched).toBe(false);
 const junk=structuredClone(a);junk.inventories[95]!.find(i=>i.id===1511)!.count--;
 expect(check(log,junk).unrelatedAssets).toBe(false);
});
const cast=(n:number,purchased=false)=>Array.from({length:n},(_,i)=>'MAGIC_ORDER_CAST '+JSON.stringify({cast:i+1,purchased})).join('\n');
const purchase=(p:Record<string,unknown>)=>'MAGIC_ORDER_PURCHASE '+JSON.stringify({rune:'Mind rune',packBefore:{air:38,mind:0,coins:300},...p});

test('high-level fallback proof requires a Wind Strike, paid rune, saved XP and retained assets',()=>{
 const f=FIXTURES.fallback,xp=magicXpForLevel(71)-1;
 const b=save({at:f.position,pack:f.inventory,bank:f.bank,magic:{level:70,xp}});
 const a=save({pack:f.inventory,bank:f.bank.map(i=>({...i,count:i.count-(i.id===AIR?1:i.id===COINS?4:0)})),magic:{level:71,xp:xp+137.5}});
 const log=[purchase({requested:1,bought:1,spent:4,packBefore:{air:2,mind:0,coins:300}}),
  'MAGIC_ORDER_CAST '+JSON.stringify({cast:1,position:{x:3223,z:3400,level:0},target:{name:'Man'}}),
  result({casts:1,coinsSpent:4,bought:{air:0,mind:1},runesUsed:{air:1,mind:1},magicXpGained:137}),logout].join('\n');
 expect(fixtureChecks(b,'fallback')).toBe(true);
 expect(Object.values(progressChecks(b,a,log,ok,71,300,1000)).every(Boolean)).toBe(true);
 expect(Object.values(fallbackChecks(b,a,log)).every(Boolean)).toBe(true);
 expect(fallbackChecks(b,a,log.replace('"Man"','"Guard"')).windStrike).toBe(false);
 expect(fallbackChecks(b,a,log.replace('"x":3223','"x":3092')).castSite).toBe(false);
 expect(fallbackChecks(b,a,log.replace('"magicXpGained":137','"magicXpGained":138')).xp).toBe(false);
 expect(fallbackChecks(b,a,log.replace('"bought":1','"bought":2')).purchase).toBe(false);
 const lost=structuredClone(a);lost.inventories[95]!.find(i=>i.id===557)!.count--;
 expect(fallbackChecks(b,lost,log).otherRunes).toBe(false);
 expect(progressChecks(b,a,log.replace('LOGOUT logged-out','LOGOUT timeout'),ok,71,300,1000).logout).toBe(false);
 expect(fixtureChecks({...b,skills:a.skills},'fallback')).toBe(false);
});

test('fallback XP checks raw gain and reconciles each truncated saved XP total',()=>{
 for(const [rawBefore,rawAfter,gain] of [[1428460,1429835,137],[1428469,1429844,138]] as const){
  const b=save({magic:{level:70,xp:0}}),a=save({magic:{level:71,xp:0}});
  b.skills[6]={index:6,rawExperience:rawBefore,xp:Math.trunc(rawBefore/10),level:70};
  a.skills[6]={index:6,rawExperience:rawAfter,xp:Math.trunc(rawAfter/10),level:71};
  const log=result({magicXpGained:gain});
  expect(a.skills[6]!.rawExperience-b.skills[6]!.rawExperience).toBe(1375);
  expect(fallbackChecks(b,a,log).xp).toBe(true);
  expect(fallbackChecks(b,a,result({magicXpGained:gain+1})).xp).toBe(false);
  expect(fallbackChecks(b,a,result({magicXpGained:137.5})).xp).toBe(false);
  const short=structuredClone(a);short.skills[6]!.rawExperience--;
  expect(fallbackChecks(b,short,log).xp).toBe(false);
  const fractional=structuredClone(a);fractional.skills[6]!.rawExperience+=0.5;
  expect(fallbackChecks(b,fractional,log).xp).toBe(false);
 }
});

test('fixtures match the work order shapes',()=>{
 expect(FIXTURES.varrock.position).toEqual({x:3185,z:3436,level:0});
 expect(FIXTURES.varrock.bank).toContainEqual({id:AIR,count:25});
 expect(FIXTURES.varrock.bank).toContainEqual({id:557,count:4});
 expect(FIXTURES.varrock.bank).toContainEqual({id:COINS,count:14911});
 expect(FIXTURES.varrock.bank).toContainEqual({id:563,count:5});
 expect(FIXTURES.short.bank.some(i=>i.id===MIND)).toBe(false);
 for(const f of Object.values(FIXTURES)){expect(f.bank.some(i=>i.id===COINS&&i.count>0)).toBe(true);if(f.inventory.length)expect(f.inventory.some(i=>i.id===TROUT)).toBe(true);}
 expect(CASES.map(c=>c.label)).toEqual(['varrock','rerun','fallback','short','alchemy','alchemy-rerun','alchemy-short']);
 expect(CASES.map(c=>c.mode)).toEqual(['progress','refusal','progress','refusal','progress','refusal','refusal']);
 // The rerun repeats the varrock account and target, so it starts at the target.
 expect(CASES[1].fixture).toBe('varrock');expect(CASES[1].env.TARGET_LEVEL).toBe(CASES[0].env.TARGET_LEVEL);
 expect(CASES[0].env.TARGET_LEVEL).toBe('37');
 expect(CASES[0].env.MAX_CASTS).toBe('5');expect(CASES[0].env.RUNE_BUDGET).toBe('1000');expect(CASES[0].env.CASH_RESERVE).toBe('10000');
 expect(CASES.find(c=>c.label==='short')!.env.RUNE_BUDGET).toBe('0');
 expect(ADMISSION).toEqual({floorGb:FREE_FLOOR_GB,startupGb:PRACTICE_STARTUP_GB});
});
test('fixture checks read the saved shape',()=>{
 const s=save({at:{x:3185,z:3436},pack:[{id:TROUT,count:1},{id:TROUT,count:1},{id:TROUT,count:1},{id:1351,count:1}],bank:FIXTURES.varrock.bank,magic:{xp:8125,level:31}});
 expect(fixtureChecks(s,'varrock')).toBe(true);
 expect(fixtureChecks({...s,position:{x:3186,z:3436,level:0}},'varrock')).toBe(false);
 expect(fixtureChecks(save({at:{x:3185,z:3436},bank:FIXTURES.varrock.bank,hp:9}),'varrock')).toBe(false);
});

test('food fixtures prevent the item333 3->0 debit from one pinned slot deletion',()=>{
 // consume_effect_stat uses inv_delslot(inv, last_slot), not a quantity debit.
 for(const fixture of ['varrock','short'] as const){
  const f=FIXTURES[fixture],before=save({at:f.position,pack:f.inventory,bank:f.bank,magic:fixture==='varrock'?{xp:8125,level:31}:{xp:magicXpForLevel(70),level:70}});
  const food=before.inventories[93]!.filter(i=>i.id===TROUT);
  expect(food.map(i=>i.count)).toEqual(Array(fixture==='varrock'?3:2).fill(1));
  expect(fixtureChecks(before,fixture)).toBe(true);
  const after=save({at:f.position,pack:f.inventory.slice(1),bank:f.bank});
  expect(totals(before).get(TROUT)!-totals(after).get(TROUT)!).toBe(1);
  const malformed=save({at:f.position,pack:[{id:TROUT,count:food.length},...f.inventory.filter(i=>i.id!==TROUT)],bank:f.bank});
  expect(fixtureChecks(malformed,fixture)).toBe(false);
 }
});
test('totals add pack, worn and bank; log lines parse by prefix',()=>{
 const s=save({pack:[{id:AIR,count:3}],bank:[{id:AIR,count:4},{id:COINS,count:9}]});
 expect(totals(s).get(AIR)).toBe(7);expect(totals(s).get(COINS)).toBe(9);
 expect(lines('MAGIC_ORDER_CAST {"cast":1}\nMAGIC_ORDER_CASTX {}\nother\nMAGIC_ORDER_CAST {"cast":2}','MAGIC_ORDER_CAST').map(c=>c.cast)).toEqual([1,2]);
 expect(unrelatedKept(s,save({pack:[{id:AIR,count:1}],bank:[{id:COINS,count:2}]}))).toBe(true);
 expect(unrelatedKept(save({bank:[{id:1511,count:5}]}),save({bank:[{id:1511,count:4}]}))).toBe(false);
 expect(unrelatedKept(save(),save({bank:[{id:1511,count:1}]}))).toBe(false);
});
const before=save({at:{x:3185,z:3436},pack:[{id:TROUT,count:3},{id:1351,count:1}],bank:[{id:AIR,count:37},{id:MIND,count:31},{id:COINS,count:400},{id:1511,count:5}]});
const after=save({pack:[{id:TROUT,count:2},{id:1351,count:1}],bank:[{id:AIR,count:23},{id:MIND,count:17},{id:COINS,count:400},{id:1511,count:5}],magic:{xp:1900,level:15}});
const goodLog=[cast(14),'MAGIC_ORDER_EAT {"id":333}',result({casts:14,eats:1}),logout].join('\n');
test('a progress segment reconciles casts, runes, coins, food and banking',()=>{
 const c=progressChecks(before,after,goodLog,ok,15,200,100);
 expect(c).toEqual({runeDebitMatched:true,coinDebit:true,foodEaten:true,unrelatedAssets:true,alive:true,purchaseOnlyWhenShort:true,
  exit:true,oneResult:true,level:true,castsExact:true,resultAccounting:true,budget:true,leftoversBanked:true,logout:true});
});
test('progress fails on a lost rune, an uneaten food debit, carried leftovers, a missing logout or a short level',()=>{
 const lost=save({...{pack:[{id:TROUT,count:2},{id:1351,count:1}]},bank:[{id:AIR,count:22},{id:MIND,count:17},{id:COINS,count:400},{id:1511,count:5}],magic:{xp:1900,level:15}});
 expect(progressChecks(before,lost,goodLog,ok,15,200,100).runeDebitMatched).toBe(false);
 expect(progressChecks(before,after,[cast(14),result({casts:14,eats:1}),logout].join('\n'),ok,15,200,100).foodEaten).toBe(false);
 // A run that took no damage need not eat; its food stays and the accounting still holds.
 const uneaten=save({pack:[{id:TROUT,count:3},{id:1351,count:1}],bank:[{id:AIR,count:23},{id:MIND,count:17},{id:COINS,count:400},{id:1511,count:5}],magic:{xp:1900,level:15}});
 const noEat=progressChecks(before,uneaten,[cast(14),result({casts:14,eats:0}),logout].join('\n'),ok,15,200,100);
 expect(noEat.foodEaten&&noEat.resultAccounting).toBe(true);
 expect(progressChecks(before,uneaten,goodLog,ok,15,200,100).foodEaten).toBe(false);
 const carried=save({pack:[{id:TROUT,count:2},{id:1351,count:1},{id:AIR,count:23},{id:MIND,count:17}],bank:[{id:COINS,count:400},{id:1511,count:5}],magic:{xp:1900,level:15}});
 expect(progressChecks(before,carried,goodLog,ok,15,200,100).leftoversBanked).toBe(false);
 expect(progressChecks(before,after,goodLog.replace('LOGOUT logged-out','LOGOUT timeout'),ok,15,200,100).logout).toBe(false);
 expect(progressChecks(before,after,goodLog,ok,16,200,100).level).toBe(false);
 expect(progressChecks(before,after,goodLog,{...ok,code:1},15,200,100).exit).toBe(false);
});
const dBefore=save({at:{x:3092,z:3243},pack:[{id:TROUT,count:4},{id:590,count:1}],bank:[{id:AIR,count:40},{id:MIND,count:2},{id:COINS,count:600},{id:1511,count:5}]});
// 2 owned casts, bought 9 mind for 36 coins, then 1 cast; the second rune pair is still carried.
const dMiddle=save({pack:[{id:TROUT,count:4},{id:590,count:1},{id:AIR,count:37},{id:MIND,count:8},{id:COINS,count:564}],bank:[{id:1511,count:5}],magic:{xp:550,level:5}});
test('a purchase made while carried runes could still cast is a double purchase',()=>{
 const seg=segmentChecks(dBefore,dMiddle,[cast(2),purchase({requested:9,bought:9,spent:36,packBefore:{air:38,mind:1,coins:300}}),cast(1,true)].join('\n'));
 expect(seg.checks.purchaseOnlyWhenShort).toBe(false);
 const coins=segmentChecks(dBefore,dMiddle,[cast(2),purchase({requested:9,bought:9,spent:35}),cast(1,true)].join('\n'));
 expect(coins.checks.coinDebit).toBe(false);
});
test('a refusal leaves skills and every item unchanged and logs out',()=>{
 const log=[result({ok:false,stop:'short runes',missing:{air:0,mind:1}}),'LOGOUT logged-out','RESULT fail magic-order short runes'].join('\n');
 const s=save({pack:[{id:TROUT,count:2}],bank:[{id:AIR,count:10},{id:COINS,count:300}]});
 const fail={code:1,timedOut:false};
 expect(refusalChecks(s,s,log,fail,'short runes')).toEqual({exit:true,refused:true,unchanged:true,noAction:true,logout:true});
 expect(refusalChecks(s,save({pack:[{id:TROUT,count:2},{id:AIR,count:10}],bank:[{id:COINS,count:300}]}),log,fail,'short runes').unchanged).toBe(false);
 expect(refusalChecks(s,save({pack:[{id:TROUT,count:2}],bank:[{id:AIR,count:9},{id:COINS,count:300}]}),log,fail,'short runes').unchanged).toBe(false);
 expect(refusalChecks(s,s,log,ok,'short runes').exit).toBe(false);
 expect(refusalChecks(s,s,log,fail,'already at target').refused).toBe(false);
});

test('alchemy consumer checks29 real CLI effects, exact credits, selected item, assets and logout',()=>{
 const f=FIXTURES.alchemy,b=save({at:f.position,bank:f.bank,magic:{xp:47825,level:55}});
 const a=save({at:f.position,bank:[{id:845,count:926},{id:COINS,count:20961},{id:590,count:1},{id:1511,count:5}],magic:{xp:94950,level:65}});
 const casts=Array.from({length:29},(_,i)=>'MAGIC_ORDER_CAST '+JSON.stringify({cast:i+1,spell:'highlvl_alchemy',itemId:845,fireCost:5,
  before:{item:1,nature:29-i,fire:145-5*i,coins:96*i,xp:47825+1625*i},
  after:{item:0,nature:28-i,fire:140-5*i,coins:96*(i+1),xp:47825+1625*(i+1)},position:f.position}));
 const log=['MAGIC_ORDER_INITIAL '+JSON.stringify({options:{alchItemId:845,target:65,maxCasts:29}}),...casts,
  result({casts:29,magicXpGained:47125,alchemy:{itemId:845,itemsUsed:29,natureUsed:29,fireUsed:145,coinsGained:2784}}),logout].join('\n');
 const check=(after=a,text=log)=>progressChecks(b,after,text,ok,65,0,0);
 expect(Object.values(check()).every(Boolean)).toBe(true);expect(fixtureChecks(b,'alchemy')).toBe(true);
 for(const id of [845,561,554,COINS,590]){
  const bad=structuredClone(a);bad.inventories[95]!.push({slot:10,id,count:1});
  expect(Object.values(check(bad)).every(Boolean)).toBe(false);
 }
 for(const text of [log.replace('LOGOUT logged-out','LOGOUT timeout'),log.replace('"coins":96','"coins":97'),log.replace('"itemId":845','"itemId":841'),log.replace('"alchItemId":845','"alchItemId":841')])
  expect(Object.values(check(a,text)).every(Boolean)).toBe(false);
});

test('magic registration reads the profile path that createBot returned',()=>{
 const p=selectMagicProofEndpoints(()=>true,()=>0),envPath='/proof/.practice/sim/bots/fixture/bot.env';
 const registration=magicRegistrationArgs('fixture',p,envPath);
 expect(registration[1]).toContain(`readFileSync(${JSON.stringify(envPath)},'utf8')`);
 expect(registration[1]).not.toContain('vendor');
});
