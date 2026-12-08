import {expect,test,spyOn} from 'bun:test';
import * as coreBot from '../../core/src/bot';
import * as walking from '../../core/src/walk';
import * as ticks from '../../core/src/ticks';
import {BotActions} from '../../../vendor/rs-sdk/sdk/actions';
import {firemakingOptions,firemakingPreflight,xpForLevel,levelForXp,logShortfall,lineTiles,nextFreeTile,rowStart,packWant,
 tinderboxPlan,tinderboxUnitMax,runFiremaking,freeRouteAccount,routeDebits,entryBudget,BURN_ROWS,DRAYNOR_BANK,TINDERBOX,
 firemakingSite,CATHERBY_SITE,DRAYNOR_SITE,LOGS,progressiveFiremakingLog,progressiveStockLog,
 planInstantWithdraw,targetLogLimit,bestLineStart} from '../src/bank-artisan/firemaking';
import type {Leg} from '../../core/src/world';
import type {Travel} from '../../core/src/travel';

test('options need a target and validate every bound',()=>{
 expect(()=>firemakingOptions({})).toThrow('invalid TARGET_LEVEL');
 expect(firemakingOptions({TARGET_LEVEL:'30'})).toEqual({target:30,maxLogs:10000,cap:20000,log:'normal',toolBudget:50,cashReserve:0});
 expect(firemakingOptions({TARGET_LEVEL:'45',LOG:'Willow',MAX_LOGS:'27',CAP:'900',TOOL_BUDGET:'0',CASH_RESERVE:'100'}))
  .toEqual({target:45,maxLogs:27,cap:900,log:'willow',toolBudget:0,cashReserve:100});
 for(const bad of [{TARGET_LEVEL:'1'},{TARGET_LEVEL:'100'},{TARGET_LEVEL:'30',LOG:'redwood'},{TARGET_LEVEL:'30',CAP:'0'},{TARGET_LEVEL:'30',MAX_LOGS:'1.5'},{TARGET_LEVEL:'30',TOOL_BUDGET:'-1'}])
  expect(()=>firemakingOptions(bad)).toThrow();
});
test('all six native logs have exact level admission, while progressive selects highest level without a stock fallback',()=>{
 for(const [log,id,level]of [['maple',1517,45],['yew',1515,60],['magic',1513,75]]as const){
  expect(LOGS[log]).toMatchObject({id,level});const o=firemakingOptions({TARGET_LEVEL:'99',LOG:log});
  expect(firemakingPreflight(o,{plane:0,baseLevel:level,level})).toBeNull();
  expect(firemakingPreflight(o,{plane:0,baseLevel:level-1,level:level-1})).toContain('need Firemaking');
 }
 for(const[level,log]of [[1,'normal'],[14,'normal'],[15,'oak'],[30,'willow'],[44,'willow'],[45,'maple'],[60,'yew'],[75,'magic'],[99,'magic']]as const)expect(progressiveFiremakingLog(level)).toBe(log);
 expect(()=>progressiveFiremakingLog(0)).toThrow();
 expect(firemakingOptions({TARGET_LEVEL:'99',PROGRESSIVE:'1',BATCH:'1'})).toMatchObject({progressive:true,batch:1});
 expect(()=>firemakingOptions({TARGET_LEVEL:'99',PROGRESSIVE:'1',BATCH:'28'})).toThrow();
});
test('actual progressive burn loop reselects after the bounded paid batch; unavailable next tier never burns a lower log',async()=>{
 const run=async(maple:number,replace=false,bad:'none'|'stock'|'unknown'='none',burnOnly=false,stock?:{willow:number;maxLogs:number})=>{
  let tick=0,generation=0,open=false,pending=0;const burns:number[]=[],withdrawals:number[]=[];
  const player={worldX:2809,worldZ:3441,level:0,lifeId:1,respawnCount:0,isDead:false};
  const skill={name:'Firemaking',level:burnOnly?99:44,baseLevel:burnOnly?99:44,experience:xpForLevel(burnOnly?99:45)-1},health={name:'Hitpoints',level:99,baseLevel:99,experience:10000};
  const bank=[{id:1519,count:stock?.willow??2,name:'Willow logs'},...maple?[{id:1517,count:maple,name:'Maple logs'}]:[]],inv:any[]=[{id:590,count:1,slot:0,name:'Tinderbox'}];
  const client={executeBotAction:async()=>{},membersAccount:true};
  const state=()=>({player,inventory:inv,equipment:[],skills:[skill,health],gameMessages:[],nearbyLocs:[],bank:{isOpen:open,items:bank},dialog:{isOpen:false},interface:{isOpen:false}});
  const s:any={name:'progressivefixture',client,tick:()=>tick,onTick:()=>()=>{},ended:new Promise(()=>{}),bankObservation:()=>({generation,items:bank}),
   sdk:{getState:state,getInventory:()=>inv,getSkill:(n:string)=>n==='Firemaking'?skill:health,getSkillXp:(n:string)=>n==='Firemaking'?skill.experience:health.experience,
    sendUseItemOnItem:async(_a:number,b:number)=>{pending=inv.find(i=>i.slot===b).id;burns.push(pending);return{success:true};}},
   bot:{openBank:async()=>{open=true;generation++;return{success:true};},closeBank:async()=>{open=false;return{success:true};},withdrawItem:async(row:any,n:number)=>{withdrawals.push(row.id);row.count-=n;for(let i=0;i<n;i++)inv.push({id:row.id,count:1,name:row.name,slot:inv.length});generation++;return{success:true};}}};
  const advance=()=>{tick++;if(pending&&bad!=='unknown'){const index=inv.findIndex(i=>i.id===pending);inv.splice(index,1);skill.experience+=pending===1519?90:135;skill.baseLevel=skill.level=burnOnly?99:45;pending=0;if(bad==='stock')inv.push({id:995,count:1,name:'Coins',slot:2});if(replace)client.executeBotAction=async()=>{};}};
  const spies=[spyOn(BotActions.prototype,'openBank').mockImplementation(s.bot.openBank),spyOn(BotActions.prototype,'closeBank').mockImplementation(s.bot.closeBank),spyOn(BotActions.prototype,'withdrawItem').mockImplementation(s.bot.withdrawItem),spyOn(ticks,'waitTicks').mockImplementation(async()=>{advance();}),spyOn(ticks,'waitUntil').mockImplementation(async(_s,test)=>{for(let i=0;i<4;i++){if(test(undefined))return true;advance();}return false;}),spyOn(walking,'sessionWalker').mockResolvedValue({}as any),spyOn(walking,'walkPath').mockImplementation(async(_d,points)=>{const p=points.at(-1)!;player.worldX=p.x;player.worldZ=p.z;return{ok:true}as any;})];
  try{return{result:await runFiremaking(s,firemakingOptions({TARGET_LEVEL:'99',MAX_LOGS:String(stock?.maxLogs??2),PROGRESSIVE:burnOnly?'0':stock?'stock':'1',LOG:burnOnly?'willow':'normal',BURN_ONLY:burnOnly?'1':'0',BATCH:'1',TOOL_BUDGET:'0'})),burns,withdrawals,bank};}finally{for(const spy of spies)spy.mockRestore();}
 };
 const at99=await run(0,false,'none',true);expect(at99.result.ok).toBe(true);expect(at99.burns).toEqual([1519,1519]);expect(at99.result.level).toBe(99);
 const good=await run(1);expect(good.result.ok).toBe(true);expect(good.burns).toEqual([1519,1517]);expect(good.withdrawals).toEqual([1519,1517]);expect(good.result.ticks).toBe(2);
 const missing=await run(0);expect(missing.result.ok).toBe(false);expect(missing.burns).toEqual([1519]);expect(missing.bank.find(i=>i.id===1519)!.count).toBe(1);
 const foreign=await run(1,true);expect(foreign.result.ok).toBe(false);expect(foreign.burns).toEqual([1519]);expect(foreign.withdrawals).toEqual([1519]);
 const drift=await run(1,false,'stock');expect(drift.result.ok).toBe(false);expect(drift.result.failure).toContain('whole-pack');expect(drift.burns).toEqual([1519]);
 const unknown=await run(1,false,'unknown');expect(unknown.result.ok).toBe(false);expect(unknown.result.failure).toContain('light effect unobserved');expect(unknown.burns).toEqual([1519]);
 // PROGRESSIVE=stock with exactly the stock the work needs: the last log meets MAX_LOGS, and the empty stock that follows is not a failure.
 const exact=await run(0,false,'none',false,{willow:1,maxLogs:1});expect(exact.result.ok).toBe(true);expect(exact.result.stop).toBe('max-logs');expect(exact.burns).toEqual([1519]);
});
test('XP table matches the server curve (Player.ts levelExperience)',()=>{
 expect([2,10,30,48].map(xpForLevel)).toEqual([80,980,7345,28266]);
 expect(levelForXp(0)).toBe(1);expect(levelForXp(79)).toBe(1);expect(levelForXp(80)).toBe(2);
 expect(levelForXp(28265)).toBe(47);expect(levelForXp(28266)).toBe(48);expect(levelForXp(1e9)).toBe(99);
});
test('preflight refuses at target, off plane 0 and below the log level',()=>{
 const o=firemakingOptions({TARGET_LEVEL:'30'});
 expect(firemakingPreflight(o,{plane:0,baseLevel:30,level:30})).toBe('already at target');
 expect(firemakingPreflight(o,{plane:1,baseLevel:1,level:1})).toBe('off plane 0');
 expect(firemakingPreflight({...o,log:'oak'},{plane:0,baseLevel:14,level:14})).toBe('Oak logs need Firemaking 15');
 expect(firemakingPreflight({...o,log:'oak'},{plane:0,baseLevel:15,level:15})).toBeNull();
 expect(firemakingPreflight(o,{plane:0,baseLevel:0,level:0})).toBe('firemaking state unknown');
});
test('shortfall counts the logs still needed at the observed XP per log',()=>{
 expect(logShortfall(48,0,1000,0)).toBe(29);
 expect(logShortfall(48,27000,1000,0)).toBe(2);
 expect(logShortfall(48,27000,1000,5)).toBe(0);
 expect(logShortfall(30,0,0,0)).toBe(1);
});
test('the burn line runs west on two rows next to Draynor bank, outside the bank zone',()=>{
 const t=lineTiles();
 expect(t.length).toBe(27+29);
 expect(t[0]).toEqual({x:3098,z:3248,row:0});expect(t[26]).toEqual({x:3072,z:3248,row:0});
 expect(t[rowStart(1)]).toEqual({x:3105,z:3250,row:1});expect(rowStart(2)).toBe(0);
 for(let i=1;i<t.length;i++)if(t[i]!.row===t[i-1]!.row)expect(t[i]!.x).toBe(t[i-1]!.x-1);
 for(const r of BURN_ROWS)expect(Math.max(Math.abs(r.sx-DRAYNOR_BANK.x),Math.abs(r.z-DRAYNOR_BANK.z))).toBeLessThanOrEqual(13);
});
test('a fire or refused tile is skipped without a stall, and a full line reports -1',()=>{
 const t=lineTiles(),fire=new Set(['3098,3248','3097,3248']);
 expect(nextFreeTile(t,0,p=>fire.has(`${p.x},${p.z}`))).toBe(2);
 expect(nextFreeTile(t,t.length-1,()=>false)).toBe(t.length-1);
 expect(nextFreeTile(t,t.length-1,p=>p.z===3250)).toBe(0);
 expect(nextFreeTile(t,5,()=>true)).toBe(-1);
});
test('a pack holds at most 27 logs, bounded by free slots and MAX_LOGS',()=>{
 expect(packWant(0,0,1000)).toBe(27);
 expect(packWant(0,1,1000)).toBe(27);
 expect(packWant(0,2,1000)).toBe(26);
 expect(packWant(10,12,1000)).toBe(16);
 expect(packWant(10,11,1000)).toBe(17);
 expect(packWant(0,1,5)).toBe(5);
 expect(packWant(27,28,1000)).toBe(0);
});
test('one tinderbox is bought only when none is owned and the budget covers it',()=>{
 const shop=[{name:'Tinderbox',count:2,buyPrice:1},{name:'Hammer',count:5,buyPrice:1}];
 expect(tinderboxPlan(0,shop,[{name:'Coins',count:25}],50)).toEqual([{name:'Tinderbox',amount:1}]);
 expect(tinderboxPlan(1,shop,[],50)).toEqual([]);
 expect(tinderboxPlan(0,[{name:'Tinderbox',count:0,buyPrice:1}],[],50)).toEqual([]);
 expect(tinderboxPlan(0,shop,[],0)).toEqual([]);
 // shop.rs2 worst case for cost 1 at sell multiplier 1300.
 expect(tinderboxUnitMax()).toBe(7);
});

// A session double that throws on any game action not expected by the case.
function fakeSession(o:{x:number;z:number;level:number;fm:number;fmXp:number;bank?:{id:number;name:string;count:number}[];inventory?:any[]}){
 const calls:string[]=[];let generation=0,open=false;
 const deny=(n:string)=>()=>{calls.push(n);throw Error(`unexpected ${n}`);};
 const skills=[{name:'Firemaking',level:o.fm,baseLevel:o.fm,experience:o.fmXp},{name:'Hitpoints',level:10,baseLevel:10,experience:1154}];
 const state=()=>({player:{worldX:o.x,worldZ:o.z,level:o.level},inventory:o.inventory??[],equipment:[],skills,gameMessages:[],nearbyLocs:[],
  bank:{isOpen:open,items:open?o.bank??[]:[]}});
 const s:any={name:'fake',tick:()=>100,onTick:()=>()=>{},ended:new Promise(()=>{}),direct:deny('direct'),
  bankObservation:()=>open?{generation,at:100,items:o.bank??[]}:null,
  sdk:{getState:state,getInventory:()=>o.inventory??[],getSkill:(n:string)=>skills.find(k=>k.name===n),getSkillXp:(n:string)=>skills.find(k=>k.name===n)?.experience,
   sendUseItemOnItem:deny('light')},
  bot:{openBank:async()=>{calls.push('openBank');open=true;generation++;return{success:true,message:'ok'};},closeBank:deny('closeBank'),
   withdrawItem:deny('withdraw'),depositItem:deny('deposit'),openShop:deny('openShop'),closeShop:deny('closeShop'),buyFromShop:deny('buy')}};
 return{s,calls};
}
test('a rerun at the target refuses before any game action',async()=>{
 const {s,calls}=fakeSession({x:3090,z:3248,level:0,fm:48,fmXp:28266});
 const r=await runFiremaking(s,firemakingOptions({TARGET_LEVEL:'48'}));
 expect(r).toMatchObject({ok:false,stop:'refused',refused:'already at target',logsBurnt:0,bankTrips:0});
 expect(calls).toEqual([]);
});
test('off plane 0 refuses before any game action',async()=>{
 const {s,calls}=fakeSession({x:3092,z:3243,level:1,fm:1,fmXp:0});
 const r=await runFiremaking(s,firemakingOptions({TARGET_LEVEL:'30'}));
 expect(r).toMatchObject({ok:false,stop:'refused',refused:'off plane 0'});
 expect(calls).toEqual([]);
});
test('short log stock refuses after the bank observation with the exact shortfall',async()=>{
 const {s,calls}=fakeSession({x:3092,z:3243,level:0,fm:1,fmXp:0,bank:[{id:1521,name:'Oak logs',count:5},{id:TINDERBOX,name:'Tinderbox',count:1}]});
 const r=await runFiremaking(s,firemakingOptions({TARGET_LEVEL:'10'}));
 expect(r).toMatchObject({ok:false,stop:'refused',refused:'short log stock: need 1 Logs, own 0, shortfall 1',shortfall:1,ownedLogs:0,bankTrips:1});
 expect(calls).toEqual(['openBank']);
});
test('the failed western entry walks to nearby Catherby on the ground without a world route or fare',async()=>{
 expect(firemakingSite({x:2863,z:3428,level:0})).toBe(CATHERBY_SITE);
 expect(firemakingSite({...DRAYNOR_BANK,level:0})).toBe(DRAYNOR_SITE);
 const tiles=lineTiles(CATHERBY_SITE.rows);
 expect(tiles[0]).toEqual({x:2812,z:3433,row:0});expect(tiles[23]).toEqual({x:2789,z:3433,row:0});
 expect(tiles[rowStart(1,CATHERBY_SITE.rows)]).toEqual({x:2829,z:3436,row:1});
 expect(rowStart(2,CATHERBY_SITE.rows)).toBe(0);
 const entry={x:2863,z:3428,level:0,fm:1,fmXp:0},{s,calls}=fakeSession(entry);
 const spies=[spyOn(coreBot,'getWorld').mockImplementation(async()=>{throw Error('distant world route forbidden');}),
  spyOn(walking,'sessionWalker').mockResolvedValue({} as any),
  spyOn(walking,'walkPath').mockImplementation(async(_deps,points,opts)=>{
   expect(points).toEqual([{x:2809,z:3441,tol:2}]);expect(opts?.maxTicks).toBe(1920);
   calls.push('Catherby ground walk');entry.x=2809;entry.z=3441;
   return{ok:true,ticks:58} as any;
  })];
 try{
  const r=await runFiremaking(s,firemakingOptions({TARGET_LEVEL:'15',MAX_LOGS:'2',CAP:'2000',TOOL_BUDGET:'0'}));
  expect(r).toMatchObject({stop:'refused',refused:'short log stock: need 1 Logs, own 0, shortfall 1',bankTrips:1,logsBurnt:0});
  expect(calls).toEqual(['Catherby ground walk','openBank']);
 }finally{for(const spy of spies)spy.mockRestore();}
});
const boat={id:'npc:tobias',kind:'boat',name:'Captain Tobias to Port Sarim',from:{x:2954,z:3147,level:0},to:{x:3029,z:3217,level:0},coins:30,
 needs:[],runes:[],run:{how:'npc',npc:'Captain Tobias',op:1,options:[]},cost:40} as Travel;
const tele={id:'tele:falador',kind:'spell',name:'Falador Teleport',from:null,to:{x:2965,z:3378,level:0},coins:0,
 needs:[],runes:[{item:'law_rune',count:1}],run:{how:'spell',component:'x'},cost:5} as Travel;
test('the entry account masks coins and consumable travel items, and any fare or consumable leg is a debit',()=>{
 const a={skills:{Hitpoints:10},varps:{},items:['coins','law_rune','pot_of_flour'],coins:80,counts:{coins:80,law_rune:3,pot_of_flour:3}};
 const free=freeRouteAccount(a,[boat,tele]);
 expect(free).toMatchObject({coins:0,items:['coins','pot_of_flour'],counts:{coins:80,pot_of_flour:3}});
 const walkLeg={kind:'walk',to:{x:3092,z:3243,level:0}} as Leg;
 expect(routeDebits([walkLeg],free)).toEqual([]);
 expect(routeDebits([{kind:'travel',travel:boat,at:boat.from,to:boat.to},walkLeg],free)).toEqual([boat.name]);
 expect(routeDebits([{kind:'travel',travel:tele,at:null,to:tele.to}],free)).toEqual([tele.name]);
 // Shaftmaker's failed entry: CAP 2000, MAX_LOGS 2 leaves 1920 ticks for the route, not 400.
 expect(entryBudget(firemakingOptions({TARGET_LEVEL:'15',MAX_LOGS:'2',CAP:'2000'}),0)).toBe(1920);
});
test('the default distant entry walks a zero-fare route inside the CAP remainder, and refuses a fare or an over-budget route before travel',async()=>{
 const o=firemakingOptions({TARGET_LEVEL:'15',MAX_LOGS:'2',TOOL_BUDGET:'0',CAP:'2000'});
 const account={skills:{Hitpoints:10},varps:{},items:['coins'],coins:80,counts:{coins:80}};
 const free=[{kind:'walk',to:{x:2934,z:3450,level:0}},{kind:'walk',to:{...DRAYNOR_BANK,level:0}}] as Leg[];
 const paid=[{kind:'walk',to:{x:2954,z:3147,level:0}},{kind:'travel',travel:boat,at:boat.from,to:boat.to},{kind:'walk',to:{...DRAYNOR_BANK,level:0}}] as Leg[];
 const run=async(plan:{legs:Leg[];cost:number})=>{
  const entry={x:2950,z:3400,level:0,fm:1,fmXp:0},{s,calls}=fakeSession(entry),planned:any[]=[];
  const world={route:(from:any,to:any,acct:any)=>{planned.push({from,to,acct});return{ok:true,...plan};}};
  const spies=[spyOn(coreBot,'getWorld').mockResolvedValue(world as any),spyOn(coreBot,'accountOf').mockReturnValue(account as any),
   spyOn(walking,'goTo').mockImplementation(async()=>{throw Error('goTo replans with coins');}),
   spyOn(walking,'sessionWalker').mockImplementation(async()=>{throw Error('distant walkPath forbidden');}),
   spyOn(walking,'walkRoute').mockImplementation(async(actor,legs,opts)=>{
    expect(actor).toBe(s);expect(legs).toBe(plan.legs);expect(opts?.signal?.aborted).toBe(false);calls.push('route');
    entry.x=DRAYNOR_BANK.x;entry.z=DRAYNOR_BANK.z;return{ok:true,ticks:plan.cost};})];
  try{return{r:await runFiremaking(s,o),calls,planned};}finally{for(const spy of spies)spy.mockRestore();}
 };
 const ok=await run({legs:free,cost:900});
 expect(ok.planned).toEqual([{from:{x:2950,z:3400,level:0},to:{...DRAYNOR_BANK,level:0},acct:expect.objectContaining({coins:0})}]);
 expect(ok.calls).toEqual(['route','openBank']);
 expect(ok.r).toMatchObject({stop:'refused',refused:'short log stock: need 1 Logs, own 0, shortfall 1',bankTrips:1,logsBurnt:0});
 const fare=await run({legs:paid,cost:500});
 expect(fare.calls).toEqual([]);
 expect(fare.r).toMatchObject({stop:'refused',refused:`route to Draynor bank takes fares or consumables: ${boat.name}`,bankTrips:0});
 const slow=await run({legs:free,cost:1921});
 expect(slow.calls).toEqual([]);
 expect(slow.r).toMatchObject({stop:'refused',refused:'route to Draynor bank estimates 1921 ticks, entry budget 1920',bankTrips:0});
});

test('PROGRESSIVE=stock burns the highest held tier the level allows: logs to 15, oak to 75, then magic', () => {
    const stock = (have: Record<number, number>) => (id: number) => have[id] ?? 0;
    const rehearsal = stock({[LOGS.normal.id]: 2, [LOGS.oak.id]: 130, [LOGS.magic.id]: 107});
    expect(progressiveStockLog(1, rehearsal)).toBe('normal');
    expect(progressiveStockLog(15, rehearsal)).toBe('oak');
    expect(progressiveStockLog(30, rehearsal)).toBe('oak');
    expect(progressiveFiremakingLog(30)).toBe('willow');
    expect(progressiveStockLog(74, rehearsal)).toBe('oak');
    expect(progressiveStockLog(75, rehearsal)).toBe('magic');
    // Magic logs gone below 99: the run falls back to the oak that is left.
    expect(progressiveStockLog(98, stock({[LOGS.oak.id]: 3}))).toBe('oak');
    expect(progressiveStockLog(10, stock({[LOGS.oak.id]: 3}))).toBeUndefined();
    expect(firemakingOptions({TARGET_LEVEL: '99', PROGRESSIVE: 'stock'})).toMatchObject({progressive: true, stock: true, batch: 27});
    expect(firemakingOptions({TARGET_LEVEL: '99', PROGRESSIVE: '1'}).stock).toBeUndefined();
    expect(() => firemakingOptions({TARGET_LEVEL: '99', PROGRESSIVE: 'yes'})).toThrow('invalid PROGRESSIVE');
    expect(firemakingOptions({TARGET_LEVEL: '99', PROGRESSIVE: 'stock', CLEAR_PACK: '1'}).clearPack).toBe(true);
    expect(firemakingOptions({TARGET_LEVEL: '99'}).clearPack).toBeUndefined();
    expect(() => firemakingOptions({TARGET_LEVEL: '99', CLEAR_PACK: 'yes'})).toThrow('invalid CLEAR_PACK');
});

test('the rehearsal stock reaches Firemaking 99 with one spare magic log of XP (25 times rates)', () => {
    const xp = 2 * 1000 + 130 * 1500 + 107 * 7595;
    expect(xp).toBeGreaterThanOrEqual(xpForLevel(99));
    expect(xp - 7595).toBeGreaterThanOrEqual(xpForLevel(99));
    expect(2 * 1000).toBeGreaterThanOrEqual(xpForLevel(15));
    expect(2 * 1000 + 125 * 1500).toBeGreaterThanOrEqual(xpForLevel(75));
});

test('finite maxLogs/target/logs-exhausted exits after the final pack log without a phantom bank open, while clearPack deposits multiple junk items', async () => {
    const runCase = async (cfg: {
        env: Record<string, string>;
        fmLevel: number;
        fmXp: number;
        bankLogs: { id: number; name: string; count: number }[];
        extraInv?: { id: number; name: string; count: number }[];
    }) => {
        let tick = 0;
        let generation = 1;
        let open = false;
        let pending = 0;
        const ops: string[] = [];
        const burns: number[] = [];
        const player = { worldX: 3092, worldZ: 3243, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        const skill = { name: 'Firemaking', level: cfg.fmLevel, baseLevel: cfg.fmLevel, experience: cfg.fmXp };
        const health = { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 };
        const bank: any[] = cfg.bankLogs.map(b => ({ ...b }));
        const inv: any[] = [
            { id: TINDERBOX, count: 1, slot: 0, name: 'Tinderbox' },
            ...(cfg.extraInv ?? []).map((item, idx) => ({ ...item, slot: idx + 1 })),
        ];
        const client = { executeBotAction: async () => {}, membersAccount: true };
        const state = () => ({
            player,
            inventory: inv,
            equipment: [],
            skills: [skill, health],
            gameMessages: [],
            nearbyLocs: [],
            bank: { isOpen: open, items: open ? bank : [] },
            dialog: { isOpen: false },
            interface: { isOpen: false },
        });
        const s: any = {
            name: 'fm-phantom-check',
            client,
            tick: () => tick,
            onTick: () => () => {},
            ended: new Promise(() => {}),
            bankObservation: () => (open ? { generation, at: tick, items: bank } : null),
            sdk: {
                getState: state,
                getInventory: () => inv,
                getSkill: (n: string) => (n === 'Firemaking' ? skill : health),
                getSkillXp: (n: string) => (n === 'Firemaking' ? skill.experience : health.experience),
                sendUseItemOnItem: async (_a: number, b: number) => {
                    pending = inv.find(i => i.slot === b)?.id ?? 0;
                    burns.push(pending);
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { ops.push('openBank'); open = true; generation++; return { success: true }; },
                closeBank: async () => { ops.push('closeBank'); open = false; return { success: true }; },
                withdrawItem: async (row: any, n: number) => {
                    ops.push(`withdraw:${row.id}:${n}`);
                    row.count -= n;
                    for (let i = 0; i < n; i++) inv.push({ id: row.id, count: 1, name: row.name, slot: inv.length });
                    generation++;
                    return { success: true };
                },
                depositItem: async (row: any) => {
                    ops.push(`deposit:${row.id}`);
                    const count = inv.filter(i => i.id === row.id).reduce((acc, i) => acc + i.count, 0);
                    for (let i = inv.length - 1; i >= 0; i--) if (inv[i].id === row.id) inv.splice(i, 1);
                    const bRow = bank.find(b => b.id === row.id);
                    if (bRow) bRow.count += count; else bank.push({ id: row.id, name: row.name, count });
                    generation++;
                    return { success: true };
                },
            },
        };
        const advance = () => {
            tick++;
            if (pending) {
                const idx = inv.findIndex(i => i.id === pending);
                if (idx >= 0) inv.splice(idx, 1);
                skill.experience += pending === LOGS.normal.id ? 40 : pending === LOGS.oak.id ? 60 : pending === LOGS.willow.id ? 90 : 135;
                skill.baseLevel = skill.level = levelForXp(skill.experience);
                pending = 0;
            }
        };
        const spies = [
            spyOn(BotActions.prototype, 'openBank').mockImplementation(s.bot.openBank),
            spyOn(BotActions.prototype, 'closeBank').mockImplementation(s.bot.closeBank),
            spyOn(BotActions.prototype, 'withdrawItem').mockImplementation(s.bot.withdrawItem),
            spyOn(ticks, 'waitTicks').mockImplementation(async () => { advance(); }),
            spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
                for (let i = 0; i < 4; i++) {
                    if (pred(undefined)) return true;
                    advance();
                }
                return false;
            }),
            spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
            spyOn(walking, 'walkPath').mockImplementation(async (_d, points) => {
                const p = points.at(-1)!;
                player.worldX = p.x;
                player.worldZ = p.z;
                return { ok: true } as any;
            }),
        ];
        try {
            const result = await runFiremaking(s, firemakingOptions(cfg.env));
            return { result, ops, burns, bank };
        } finally {
            for (const spy of spies) spy.mockRestore();
        }
    };

    // 1. max-logs exact pack + clearPack deposits multiple junk items in one bank visit without reopening at the end.
    const maxLogsCase = await runCase({
        env: { TARGET_LEVEL: '99', LOG: 'normal', MAX_LOGS: '2', CLEAR_PACK: '1', TOOL_BUDGET: '0' },
        fmLevel: 1,
        fmXp: 0,
        bankLogs: [{ id: LOGS.normal.id, name: 'Logs', count: 10 }],
        extraInv: [{ id: 1351, name: 'Bronze axe', count: 1 }, { id: 1925, name: 'Bucket', count: 1 }],
    });
    expect(maxLogsCase.result).toMatchObject({ ok: true, stop: 'max-logs', logsBurnt: 2, bankTrips: 1 });
    expect(maxLogsCase.burns).toEqual([LOGS.normal.id, LOGS.normal.id]);
    expect(maxLogsCase.ops.filter(o => o === 'openBank')).toHaveLength(1);
    expect(maxLogsCase.ops.filter(o => o.startsWith('deposit:'))).toEqual(['deposit:1351', 'deposit:1925']);

    // 2. target reached on final pack log skips phantom second bank visit.
    const targetCase = await runCase({
        env: { TARGET_LEVEL: '2', LOG: 'normal', MAX_LOGS: '10', TOOL_BUDGET: '0' },
        fmLevel: 1,
        fmXp: xpForLevel(2) - 40,
        bankLogs: [{ id: LOGS.normal.id, name: 'Logs', count: 1 }],
    });
    expect(targetCase.result).toMatchObject({ ok: true, stop: 'target', logsBurnt: 1, bankTrips: 1 });
    expect(targetCase.burns).toEqual([LOGS.normal.id]);
    expect(targetCase.ops.filter(o => o === 'openBank')).toHaveLength(1);

    // 3. progressive BATCH=1 leveling 44 -> 45 with zero Maple logs stops logs-exhausted without phantom bank open.
    const progExhausted = await runCase({
        env: { TARGET_LEVEL: '99', PROGRESSIVE: '1', BATCH: '1', MAX_LOGS: '5', TOOL_BUDGET: '0' },
        fmLevel: 44,
        fmXp: xpForLevel(45) - 1,
        bankLogs: [{ id: LOGS.willow.id, name: 'Willow logs', count: 3 }],
    });
    expect(progExhausted.result).toMatchObject({ ok: false, stop: 'logs-exhausted', logsBurnt: 1, bankTrips: 1 });
    expect(progExhausted.burns).toEqual([LOGS.willow.id]);
    expect(progExhausted.ops.filter(o => o === 'openBank')).toHaveLength(1);
});

test('planInstantWithdraw decomposes exact bank withdrawals into <= maxPackets instant presets without Withdraw-X', () => {
    // Exact preset amounts prefer 1/5/10 over Withdraw-All (-1), even when draining the bank count.
    expect(planInstantWithdraw(0, 1, 1, 28, 5)).toEqual([{ slot: 0, amount: 1 }]);
    expect(planInstantWithdraw(2, 10, 10, 27, 5)).toEqual([{ slot: 2, amount: 10 }]);
    // Non-preset exact bank count or exact free-slot fill collapses to one Withdraw-All (-1) packet.
    expect(planInstantWithdraw(2, 2, 2, 27, 5)).toEqual([{ slot: 2, amount: -1 }]);
    expect(planInstantWithdraw(2, 3, 3, 27, 5)).toEqual([{ slot: 2, amount: -1 }]);
    expect(planInstantWithdraw(2, 27, 5000, 27, 5)).toEqual([{ slot: 2, amount: -1 }]);
    // Stackables use Withdraw-All only when draining the full bank stack, not on free-slot equality.
    expect(planInstantWithdraw(0, 27, 500, 27, 4, true)).toBeNull();
    expect(planInstantWithdraw(0, 500, 500, 27, 5, true)).toEqual([{ slot: 0, amount: -1 }]);
    // Multi-packet preset decompositions stay within maxPackets.
    expect(planInstantWithdraw(5, 2, 5074, 23, 4)).toEqual([{ slot: 5, amount: 1 }, { slot: 5, amount: 1 }]);
    expect(planInstantWithdraw(5, 3, 100, 27, 5)).toEqual([{ slot: 5, amount: 1 }, { slot: 5, amount: 1 }, { slot: 5, amount: 1 }]);
    expect(planInstantWithdraw(5, 7, 100, 27, 5)).toEqual([{ slot: 5, amount: 5 }, { slot: 5, amount: 1 }, { slot: 5, amount: 1 }]);
    expect(planInstantWithdraw(5, 26, 100, 27, 5)).toEqual([{ slot: 5, amount: 10 }, { slot: 5, amount: 10 }, { slot: 5, amount: 5 }, { slot: 5, amount: 1 }]);
    // Exceeding maxPackets returns null so the caller falls back cleanly.
    expect(planInstantWithdraw(5, 19, 100, 27, 5)).toBeNull();
    expect(planInstantWithdraw(5, 2, 100, 27, 1)).toBeNull();
    expect(planInstantWithdraw(5, 0, 100, 27, 5)).toBeNull();
});

test('targetLogLimit bounds withdrawals from observed server XP rate without under-withdrawing fractional tiers', () => {
    expect(targetLogLimit(20, 2000, LOGS.oak.id, 0)).toBe(Infinity);
    // 25x server: normal -> 1000 XP, oak -> 1500 XP, magic -> 7595 XP.
    expect(targetLogLimit(20, 2000, LOGS.oak.id, 25)).toBe(1);
    expect(targetLogLimit(76, 191037, LOGS.magic.id, 25)).toBe(2);
    expect(targetLogLimit(76, 206227, LOGS.magic.id, 25)).toBe(0);
    // 1x server: normal -> 40 XP.
    expect(targetLogLimit(2, 40, LOGS.normal.id, 1)).toBe(1);
    // Yew (2025 tenths) floors to 5062 XP/log at 25x so rounding never under-withdraws.
    expect(targetLogLimit(61, xpForLevel(61) - 5063, LOGS.yew.id, 25)).toBe(2);
});

test('bestLineStart picks the closest contiguous free burn run for single-trip and returning batches', () => {
    const catherby = lineTiles(CATHERBY_SITE.rows);
    const cathPick = bestLineStart(catherby, { x: 2807, z: 3441 }, CATHERBY_SITE.bank, 2, false, () => false);
    expect(catherby[cathPick]).toEqual({ x: 2809, z: 3436, row: 1 });

    const draynor = lineTiles(DRAYNOR_SITE.rows);
    const lowTrip1 = bestLineStart(draynor, { x: 3092, z: 3243 }, DRAYNOR_SITE.bank, 2, true, () => false);
    expect(draynor[lowTrip1]!.z).toBe(3248);
    expect(Math.abs(draynor[lowTrip1]!.x - DRAYNOR_SITE.bank.x)).toBeLessThanOrEqual(2);

    // When Row 0 around the bank holds fires from Trip 1, Trip 2 picks an adjacent Row 0 tile or nearby Row 1 tile.
    const row0Fires = new Set(Array.from({ length: 10 }, (_, j) => `${3097 - j},3248`));
    const highTrip2 = bestLineStart(draynor, { x: 3092, z: 3245 }, DRAYNOR_SITE.bank, 2, false, t => row0Fires.has(`${t.x},${t.z}`));
    expect(draynor[highTrip2]).toEqual({ x: 3092, z: 3250, row: 1 });

    // Full 27-log pack still selects the 27-tile Row 0 run.
    const fullPack = bestLineStart(draynor, { x: 3092, z: 3243 }, DRAYNOR_SITE.bank, 27, true, () => false);
    expect(fullPack).toBe(0);

    // Fully blocked rows return -1 so the caller falls back to rowStart.
    expect(bestLineStart(draynor, { x: 3092, z: 3243 }, DRAYNOR_SITE.bank, 2, false, () => true)).toBe(-1);
});

test('direct runFiremaking batches tinderbox + logs in one tick, skips walk-closed closeBank, prefers orthogonal booth, and avoids leftover trip-3', async () => {
    let tick = 1;
    let generation = 1;
    let open = false;
    const directLog: string[] = [];
    const closeBankCalls: number[] = [];
    const withdrawItemCalls: number[] = [];
    const player = { worldX: 3092, worldZ: 3243, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
    const skill = { name: 'Firemaking', level: 1, baseLevel: 1, experience: 0 };
    const health = { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 };
    const bank: { slot: number; id: number; name: string; count: number }[] = [
        { slot: 0, id: TINDERBOX, name: 'Tinderbox', count: 1 },
        { slot: 1, id: LOGS.normal.id, name: 'Logs', count: 2 },
        { slot: 2, id: LOGS.oak.id, name: 'Oak logs', count: 3 },
    ];
    const inv: { slot: number; id: number; name: string; count: number }[] = [];
    const booths = [
        { id: 2213, name: 'Bank booth', x: 3091, z: 3242, distance: 1, optionsWithIndex: [{ text: 'Use', opIndex: 1 }, { text: 'Use-quickly', opIndex: 2 }] },
        { id: 2213, name: 'Bank booth', x: 3091, z: 3243, distance: 1, optionsWithIndex: [{ text: 'Use', opIndex: 1 }, { text: 'Use-quickly', opIndex: 2 }] },
        { id: 2213, name: 'Bank booth', x: 3091, z: 3245, distance: 2, optionsWithIndex: [{ text: 'Use', opIndex: 1 }, { text: 'Use-quickly', opIndex: 2 }] },
    ];
    let pendingBurn: { id: number; doneTick: number } | null = null;
    const state = () => ({
        player,
        inventory: inv,
        equipment: [],
        skills: [skill, health],
        gameMessages: [],
        nearbyLocs: booths,
        bank: { isOpen: open, noteMode: false, items: open ? bank : [] },
        dialog: { isOpen: false },
        interface: { isOpen: open },
    });
    const advance = () => {
        tick++;
        if (pendingBurn && tick >= pendingBurn.doneTick) {
            const id = pendingBurn.id;
            pendingBurn = null;
            skill.experience += id === LOGS.normal.id ? 1000 : 1500;
            skill.baseLevel = skill.level = levelForXp(skill.experience);
            player.worldX -= 1;
        }
    };
    const client = { collectBotState: () => ({}), executeBotAction: async () => ({ success: true }), membersAccount: true };
    const s: any = {
        name: 'fm-direct-cadence',
        client,
        tick: () => tick,
        onTick: () => () => {},
        ended: new Promise(() => {}),
        bankObservation: () => (open ? { generation, at: tick, items: bank.filter(b => b.count > 0) } : null),
        direct: async (action: any) => {
            directLog.push(`${tick}:${action.type}:${action.slot ?? `${action.x},${action.z}`}:${action.amount ?? action.optionIndex ?? ''}`);
            if (action.type === 'interactLoc' && action.locId === 2213 && action.optionIndex === 2) {
                player.worldX = action.x + 1;
                player.worldZ = action.z;
                open = true;
                generation++;
                return { success: true };
            }
            if (action.type === 'bankWithdraw') {
                const row = bank[action.slot];
                if (!open || !row || row.count <= 0) return { success: false };
                const free = 28 - inv.length;
                const amt = action.amount === -1 ? Math.min(row.count, free) : Math.min(action.amount, row.count, free);
                row.count -= amt;
                for (let k = 0; k < amt; k++) inv.push({ slot: inv.length, id: row.id, name: row.name, count: 1 });
                generation++;
                return { success: true };
            }
            return { success: true };
        },
        sdk: {
            getState: state,
            getInventory: () => inv,
            getSkill: (n: string) => (n === 'Firemaking' ? skill : health),
            getSkillXp: (n: string) => (n === 'Firemaking' ? skill.experience : health.experience),
            sendUseItemOnItem: async (_a: number, b: number) => {
                const idx = inv.findIndex(i => i.slot === b);
                if (idx < 0) return { success: false };
                const [removed] = inv.splice(idx, 1);
                pendingBurn = { id: removed!.id, doneTick: tick + 4 };
                return { success: true };
            },
        },
        bot: {
            openBank: async () => { open = true; generation++; return { success: true }; },
            closeBank: async () => { closeBankCalls.push(tick); open = false; return { success: true }; },
            withdrawItem: async () => { withdrawItemCalls.push(tick); return { success: false }; },
        },
    };
    const spies = [
        spyOn(BotActions.prototype, 'openBank').mockImplementation(s.bot.openBank),
        spyOn(BotActions.prototype, 'closeBank').mockImplementation(s.bot.closeBank),
        spyOn(BotActions.prototype, 'withdrawItem').mockImplementation(s.bot.withdrawItem),
        spyOn(ticks, 'waitTicks').mockImplementation(async () => { advance(); }),
        spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            for (let i = 0; i < 6; i++) {
                if (pred(undefined)) return true;
                advance();
            }
            return false;
        }),
        spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
        spyOn(walking, 'walkPath').mockImplementation(async (_d, points) => {
            // MoveClickHandler clears the bank modal synchronously on the walk tick.
            open = false;
            const p = points.at(-1)!;
            player.worldX = p.x;
            player.worldZ = p.z;
            advance();
            return { ok: true, ticks: 1 } as any;
        }),
    ];
    try {
        const r = await runFiremaking(s, firemakingOptions({ TARGET_LEVEL: '20', PROGRESSIVE: 'stock', TOOL_BUDGET: '0' }));
        expect(r).toMatchObject({ ok: true, stop: 'target', logsBurnt: 3, xpGained: 3500, bankTrips: 2, tinderbox: { source: 'bank', spent: 0 } });
        // Trip 1 opens the orthogonally adjacent booth (3091,3243) rather than the diagonal (3091,3242).
        expect(directLog[0]).toBe('1:interactLoc:3091,3243:2');
        // Tinderbox (slot 0, x1) and normal logs (slot 1, x-1 all) batch on the same tick with zero Withdraw-X fallback.
        expect(directLog[1]).toBe('1:bankWithdraw:0:1');
        expect(directLog[2]).toBe('1:bankWithdraw:1:-1');
        expect(withdrawItemCalls).toEqual([]);
        // Walk closes the bank on every trip, and Trip 2 withdraws exactly 1 oak log leaving 0 leftovers and 0 closeBank waits.
        expect(closeBankCalls).toEqual([]);
        expect(bank.find(b => b.id === LOGS.oak.id)!.count).toBe(2);
        expect(directLog.filter(l => l.includes('bankWithdraw:2:'))).toHaveLength(1);
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
});

test('PACK_ONLY=1 skips entry bank open when tinderbox and logs are already in the pack', async () => {
    expect(firemakingOptions({ TARGET_LEVEL: '30', PACK_ONLY: '1' })).toMatchObject({ packOnly: true });
    let tick = 0;
    const player = { worldX: 3085, worldZ: 3244, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
    const skill = { name: 'Firemaking', level: 1, baseLevel: 1, experience: 0 };
    const health = { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 };
    const inv: any[] = [
        { id: TINDERBOX, count: 1, slot: 0, name: 'Tinderbox' },
        { id: LOGS.normal.id, count: 1, slot: 1, name: 'Logs' },
    ];
    let pending = false;
    const s: any = {
        name: 'packonlyfixture',
        client: { executeBotAction: async () => {}, membersAccount: false },
        tick: () => tick,
        onTick: () => () => {},
        ended: new Promise(() => {}),
        bankObservation: () => null,
        sdk: {
            getState: () => ({
                player,
                inventory: inv,
                equipment: [],
                skills: [skill, health],
                gameMessages: [],
                nearbyLocs: [],
                bank: { isOpen: false, items: [] },
                dialog: { isOpen: false },
                interface: { isOpen: false },
            }),
            getInventory: () => inv,
            getSkill: (n: string) => (n === 'Firemaking' ? skill : health),
            getSkillXp: (n: string) => (n === 'Firemaking' ? skill.experience : health.experience),
            sendUseItemOnItem: async (_a: number, b: number) => {
                const idx = inv.findIndex(i => i.slot === b);
                if (idx < 0) return { success: false };
                inv.splice(idx, 1);
                pending = true;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => { throw Error('unexpected openBank'); },
            closeBank: async () => ({ success: true }),
            withdrawItem: async () => { throw Error('unexpected withdrawItem'); },
        },
    };
    const advance = () => {
        tick++;
        if (pending) {
            skill.experience += 1000;
            skill.baseLevel = skill.level = 10;
            pending = false;
        }
    };
    const spies = [
        spyOn(BotActions.prototype, 'openBank').mockImplementation(s.bot.openBank),
        spyOn(ticks, 'waitTicks').mockImplementation(async () => { advance(); }),
        spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            for (let i = 0; i < 4; i++) {
                if (pred(undefined)) return true;
                advance();
            }
            return false;
        }),
        spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
        spyOn(walking, 'walkPath').mockImplementation(async (_d, points) => {
            const p = points.at(-1)!;
            player.worldX = p.x;
            player.worldZ = p.z;
            return { ok: true, ticks: 1 } as any;
        }),
    ];
    try {
        const r = await runFiremaking(s, firemakingOptions({ TARGET_LEVEL: '10', LOG: 'normal', TOOL_BUDGET: '0', PACK_ONLY: '1' }), DRAYNOR_SITE);
        expect(r).toMatchObject({ ok: true, stop: 'target', logsBurnt: 1, bankTrips: 0, tinderbox: { source: 'pack', spent: 0 } });
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
});
