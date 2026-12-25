import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { goalCards,goalPlan,goalProgress,questPointObservation,type GoalInputs,type OwnerGoals } from './goals';
import { healthObservation,remoteBots } from './fleet-view';
test('dashboard goals come from the current plan, not the historical request ledger', () => {
    const text=readFileSync(new URL('../../docs/plans/joined-plan.md',import.meta.url),'utf8');
    const plan=goalPlan(text);
    expect(plan.available).toBe(true);expect(plan.paused).toBe(false);
    expect(plan.lanes.map(l=>l.title)).toContain('Specialist hiscores');
    expect(plan.lanes.every(l=>l.target.length>0&&l.next.length>0)).toBe(true);
    expect(goalPlan('').available).toBe(false);
    const paused=text.replace(/^\*\*Live work authorized.*$/m,'**Execution paused by the user.**').replace('## Goals and next evidence','## Goals and next evidence after resume');
    expect(goalPlan(paused)).toEqual({...plan,paused:true});
    expect(goalPlan(text.replace(/^## Lanes\s*$/m,'## Historical goals')).available).toBe(false);
    const legacy=text.replace(/^## Lanes\s*$/m,'## Goals and next evidence');
    expect(goalPlan(legacy)).toEqual(plan);
    expect(goalPlan(legacy.replace('## Goals and next evidence','## Goals and next evidence after resume'))).toEqual(plan);
    // A later unrelated table must not fill a missing lane in the owning section.
    expect(goalPlan(text.replace(/^\| Specialist hiscores.*\r?\n/m,'')+'\n## Archive\n| Specialist hiscores | Old | Old |\n').available).toBe(false);
});

const now=1_000_000;
const bot=(name='Worker')=>({name,server:'rs-sdk-demo.fly.dev',at:now-1000,bankAt:now-1000,bank:[{id:314,name:'Feather',count:100}],equipment:[],skills:[{name:'Mining',level:99,xp:2_000_000},{name:'Stat18',level:99,xp:2_000_000}],ranks:[],operation:'observed'});
const inputs=():GoalInputs=>({requirements:[{item:'Feathers',count:100},{item:'Bronze sword',count:1}],items:[{id:314,name:'Feather'},{id:1277,name:'Bronze sword'}],quests:[{questPoints:1}],questConstants:'^first_questpoints = 1\n^second_questpoints = 2',receipts:{}});
const state=(bots:any[]=[bot()]):any=>({now,bots,boards:[{board:'Mining'},{board:'Equipment',kind:'value'}],objectives:{paused:true},race:null,gates:null});
function ownerLedger():OwnerGoals{
 const levels={Attack:99,Strength:99,Defence:99,Ranged:99,Magic:99,Prayer:99,Hitpoints:99};
 const evidence=[{source:'research/hiscores-live.json',at:now-1000,ageMs:1000}];
 return{version:1,at:now-500,
  main:{modelTicks:50,recordTicks:100,launchTargetTicks:98,gapTicks:0,rank:null,rankAt:null,rank1:null,evidence},
  specialists:{targets:[{account:'candidate',board:'Ranged',planTicks:80,recordTicks:100,rehearsalTicks:90,marginTicks:10,rank:null,rankAt:null,rank1:null,evidence}],rank1s:[{account:'winner',board:'Fishing',rank:1,at:now-1000,source:'research/hiscores-live.json'}],scopeKnown:false,evidence},
  quests:{complete:2,total:3,remaining:['Sheep'],observedAccounts:2,evidence},
  collection:{targets:2,held:1,missing:[{item:'Shark',id:385,need:10,owned:3,verifyOwned:2,consumer:'army:other:tribrid'}],scopeKnown:false,evidence},
  army:{roster:['soldier','other'],accounts:[{account:'soldier',levels,missingLevels:0,maxed:true,at:now-1000},{account:'other',levels:{...levels,Prayer:98},missingLevels:1,maxed:false,at:now-1000}],maxed:1,missingLevels:1,creditedKills:null,wildernessControl:null,evidence},
  metrics:{},remaining:['Useful item scope unknown','Player kill proof unknown'],done:false};
}
const split=(label:string,state:'done'|'next'|'open',ticks:number|null=null)=>({id:label.toLowerCase(),label,state,ticks,delta:null,rank:null,leader:null});
const run=(over:any={})=>({account:'Racer',state:'playing',note:null,clock:900,stage:null,next:[],splits:[split('Attack','done',500),split('Agility','next',1200),split('Overall','open',5000)],done:1,open:2,toBeat:-400,miss:100,score:9000,delta:-1000,source:null,waiting:[],...over});
const race=(...runs:any[])=>({at:now,snapshotAt:now,target:{name:'rival',ticks:5400},second:{name:'next',ticks:5600},best:{account:'Winner',score:10_000,times:{}},finished:[{account:'Winner',score:10_000,times:{},rank:2}],runs,faults:[]});
const cardsOf=(over:any={},ledger:any=ownerLedger())=>goalProgress({...state(),objectives:{paused:false},scoreboard:{available:true,goals:ledger},...over},inputs());
test('the goal cards read the goal ledger, not wealth, the best skills of the fleet or the boards that a model wins',()=>{
 const cards=cardsOf({race:{wins:24,rows:[{id:'overall',real:{finish:9999,slack:-9999},deadline:1}]}});
 expect(cards.map(c=>c.title)).toEqual(['Iron Man race','Rank 1 in Overall','Skill boards','Every quest','Items and gear','PK army']);
 expect(cards.slice(1).map(c=>c.metric)).toEqual(['Haggis has not started','1 at rank 1','2 of 3','1 of 2 supplies','1 of 2 maxed']);
 expect(cards[1]!.rows.find(r=>r.label==='Plan')).toMatchObject({value:'50 ticks',source:'research/hiscores-live.json',at:now-1000});
 expect(cards[3]).toMatchObject({share:2/3,blocker:'Sheep.',next:'Finish Sheep.'});
 expect(JSON.stringify(cards)).not.toMatch(/unknown|null|undefined|\bms\b|24 boards|Fleet & wealth/i);
 expect(goalProgress({...state(),scoreboard:{available:true,goals:{...ownerLedger(),version:2}}},inputs())[0]!.title).toBe('Fleet & wealth');
});
test('a wrong record behind the goal cards costs only these cards',()=>{
 const ledger=ownerLedger();delete (ledger.specialists.targets[0] as any).account;
 const wrong={...state(),objectives:{paused:false},scoreboard:{available:true,goals:ledger}};
 expect(()=>goalProgress(wrong,inputs())).toThrow();
 const cards=goalCards(wrong,inputs());
 expect(cards).toHaveLength(1);
 expect(cards[0]).toMatchObject({title:'Goals',metric:'Not known',next:'Repair the record, or the program that writes it.',rows:[]});
 expect(cards[0]!.blocker).toContain('A record behind these cards is wrong: ');
 expect(goalCards(state(),inputs())).toEqual(goalProgress(state(),inputs()));
});
test('the race stands first with its boards, the forecast against rank 1 and against our best run',()=>{
 const first=(...runs:any[])=>cardsOf({splits:race(...runs)})[0]!;
 expect(first(run())).toMatchObject({metric:'1 of 3 boards',share:1/3,opens:'race',blocker:'Agility, Overall.',next:'Agility closes at about 1,200 ticks.',
  meta:'Racer plays.\nThe forecast for Overall is 400 ticks ahead of rank 1, give or take 100.\nThe forecast score is 1,000 better than our best run, Winner.'});
 expect(first(run({state:'held',toBeat:50,delta:200})).meta).toBe('Racer is on hold.\nOverall is too close to call: the forecast is 50 ticks behind rank 1, give or take 100.\nThe forecast score is 200 worse than our best run, Winner.');
 expect(first(run({toBeat:null,delta:null})).meta).toBe('Racer plays.');
 // Overall is finished while other boards are open. A run that holds rank 1 is set against rank 2.
 const closed={splits:[split('Overall','done',5000),split('Agility','next',6000)],miss:null,delta:null};
 expect(first(run(closed)).meta).toBe('Racer plays.\nOverall is finished, 400 ticks ahead of rank 1.');
 expect(cardsOf({splits:{...race(run({...closed,toBeat:-600})),target:{name:'racer',ticks:5000}}})[0]!.meta).toBe('Racer plays.\nOverall is finished at rank 1, 600 ticks ahead of rank 2.');
 // A run that plays goes before one that waits, and a finished run is not in play.
 expect(first(run({account:'Waits',state:'held'}),run()).meta).toStartWith('Racer plays.');
 // A run that ended a moment ago is our best run when its score is lower, before the hiscores name it.
 expect(first(run({state:'done'}))).toMatchObject({metric:'No run is in play',meta:'Our best run is Racer, with a score of 9,000.'});
 expect(first(run({state:'done',score:11_000}))).toMatchObject({metric:'No run is in play',meta:'Our best run is Winner, with a score of 10,000.'});
 expect(first().rows).toMatchObject([{label:'Winner',value:'score 10,000 · Overall rank 2'}]);
 expect(cardsOf()[0]).toMatchObject({metric:'No run is in play',meta:'',rows:[]});
});
test('the card of the main account says that it has not started, how old a rank is, and what the plan lacks',()=>{
 const main=(over:any,bots:any[]=[])=>cardsOf({bots},{...ownerLedger(),main:{...ownerLedger().main,...over}})[1]!;
 const none=main({modelTicks:null,gapTicks:null,recordTicks:117_250,launchTargetTicks:114_905});
 expect(none).toMatchObject({metric:'Haggis has not started',meta:'Rank 1 is 117,250 ticks. The target is 114,905, 2% better.',blocker:'The plan has no time for Overall, because it does not cover every skill yet.'});
 expect(main({modelTicks:120,gapTicks:22}).next).toBe('Cut 22 ticks from the plan, then play the whole route on practice.');
 expect(main({},[{name:'Haggis',main:true,at:now-5}]).metric).toBe('Haggis has no rank yet');
 expect(main({rank:1,rankAt:now-1000,rank1:true})).toMatchObject({metric:'Haggis is rank 1',blocker:'',next:'Keep the rank.'});
 expect(main({recordTicks:null,launchTargetTicks:null})).toMatchObject({meta:'',next:'Read the high scores again.'});
});
test('an army account is maxed only with all seven skills, and the card names what it lacks',()=>{
 const army=cardsOf({bots:[bot('Other')]})[5]!;
 expect(army.rows.map(r=>[r.label,r.value])).toEqual([['soldier','maxed'],['Other','Prayer 98'],['1 file read','']]);
 expect(army.next).toBe('Other is the closest: Prayer 98.');
 expect(army.blocker).toBe('Nothing measures yet who holds the Wilderness.');
 expect(army.meta).not.toContain('player kills');
});
test('named supplies are never proof of all useful items and the best gear',()=>{
 const items=cardsOf()[4]!;
 expect(items.blocker).toBe('One supply is short, and all of them stood in a bank at the last look. The full list of useful items and best gear is not made yet.');
 expect(items.next).toBe('Check that the 2 Shark still stand in the bank, for the tribrid kit of other.');
 expect(items.rows.find(r=>r.label==='Shark')).toMatchObject({value:'3 of 10 · 2 at the last look',source:'army:other:tribrid'});
});
test('a card says what its files do not prove, and how old the files are that it read',()=>{
 const g=ownerLedger(),later=30*864e5;g.quests.evidence=[{source:'a/One.json',at:now,ageMs:0},{source:'a/Two.json',at:later-100,ageMs:100},{source:'b/Three.json',at:null,ageMs:null,gap:'It is not there'}];
 expect(cardsOf({now:later},g)[3]!.rows.slice(1)).toEqual([{label:'It is not there',value:'',source:'b/Three.json',tone:'warn'},{label:'2 files read',value:'the oldest is 30 days old',source:'a/One.json; a/Two.json',tone:'dm'}]);
});
test('skill boards name the plan that beats its record, or the closest one that does not',()=>{
 const boards=(...margins:(number|null)[])=>cardsOf({},{...ownerLedger(),specialists:{...ownerLedger().specialists,rank1s:[],targets:margins.map((marginTicks,i)=>({account:`bot${i}`,board:'Ranged',planTicks:marginTicks===null?null:100-marginTicks,recordTicks:100,rehearsalTicks:null,marginTicks,rank:null,rankAt:null,rank1:null,evidence:[]}))}})[2]!;
 expect(boards(5,-3)).toMatchObject({metric:'None at rank 1 yet',blocker:'',next:'bot0 on Ranged: the plan is 5 ticks under the record. Prove it on practice.'});
 expect(boards(-9,-3,null)).toMatchObject({blocker:'No plan beats its record yet. 2 are too slow, 1 have no plan.',next:'bot1 on Ranged is the closest, 3 ticks over the record. Cut its plan.'});
 expect(boards(null).next).toBe('Make a plan for the first board.');
 expect(boards()).toMatchObject({meta:'',blocker:'No account is named for a board.',next:''});
});
test('quest points prefer the newest dated account observation and direct state wins ties, including zero',()=>{
 const base={...bot(),guildFacts:{varps:{qp:55}},ranksAt:now-2000,ranks:[{board:'Quest Points',level:50}]};
 expect(questPointObservation(base,now)).toEqual({points:55,at:base.at,source:'status'});
 expect(questPointObservation({...base,ranksAt:now-500},now)).toEqual({points:50,at:now-500,source:'hiscores'});
 expect(questPointObservation({...base,ranksAt:base.at},now)?.source).toBe('status');
 expect(questPointObservation({...base,guildFacts:{varps:{qp:0}}},now)).toEqual({points:0,at:base.at,source:'status'});
 expect(questPointObservation({...base,ranksAt:1,ranks:[{board:'Quest Points',level:60,at:now-1}]},now))
  .toEqual({points:60,at:now-1,source:'hiscores'});
});
test('invalid QP values and explicit unknown dates cannot become current QP or borrow a different date',()=>{
 const base={...bot(),guildFacts:{varps:{qp:55}},ranksAt:now-2000,ranks:[{board:'Quest Points',level:50}]};
 for(const qp of [undefined,null,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'55']){
  expect(questPointObservation({...base,guildFacts:{varps:{qp}}},now)).toEqual({points:50,at:now-2000,source:'hiscores'});
  expect(questPointObservation({...base,guildFacts:{varps:{qp}},ranks:[{board:'Quest Points',level:qp}]},now)).toBeNull();
 }
 for(const at of [undefined,null,0,-1,now+1,NaN,Infinity,'999999']){
  expect(questPointObservation({...base,at},now)).toEqual({points:50,at:now-2000,source:'hiscores'});
  expect(questPointObservation({...base,at,ranks:[{board:'Quest Points',level:50,at}]},now)).toBeNull();
 }
 expect(questPointObservation({...bot(),at:undefined,guildFacts:{varps:{qp:55}},ranks:[{board:'Quest Points',level:50}]},now)).toBeNull();
});
test('QP observations retain their live account identity instead of using practice, foreign or mismatched records',()=>{
 const base={...bot(),guildFacts:{varps:{qp:55}},ranksAt:now-2000,ranks:[{board:'Quest Points',level:50}]};
 for(const change of [{practice:true},{server:'localhost:8888'},{server:null},{name:'invalid!'},{account:'Other'}])
  expect(questPointObservation({...base,...change},now)).toBeNull();
 for(const change of [{account:'Other'},{name:'Other'},{server:'foreign'},{practice:true}]){
  expect(questPointObservation({...base,guildFacts:{...base.guildFacts,...change}},now)).toEqual({points:50,at:now-2000,source:'hiscores'});
  expect(questPointObservation({...base,guildFacts:null,ranks:[{...base.ranks[0],...change}]},now)).toBeNull();
 }
 expect(questPointObservation({...base,server:'RS-SDK-DEMO.FLY.DEV',guildFacts:{...base.guildFacts,account:'worker'}},now)?.source).toBe('status');
});
test('goal rows show selected QP source and original date without adding quest completion proof',()=>{
 const shared={...bot(),remote:true,side:'cloud',guildFacts:{varps:{qp:55}},ranksAt:now-2000,ranks:[{board:'Quest Points',level:50}]};
 const goals=goalProgress(state([shared]),inputs())[2]!;
 expect(goals.rows.find(r=>r.label==='Worker recorded QP')).toMatchObject({value:'55/3 · not a quest census',at:shared.at,source:'fleet/snapshots/cloud.json'});
 expect(goals.blocker).toContain('0/1 account journals observed');
 expect(goals.rows.find(r=>r.label==='Guild chain · live')?.value).toBe('unproved');
 const ranks=goalProgress(state([{...shared,ranksAt:now-500}]),inputs())[2]!;
 expect(ranks.rows.find(r=>r.label==='Worker recorded QP')).toMatchObject({value:'50/3 · not a quest census',at:now-500,source:'hiscore snapshot'});
 expect(goalProgress(state([{...shared,guildFacts:null,ranksAt:null}]),inputs())[2]!.rows.some(r=>r.label==='Worker recorded QP')).toBe(false);
});
test('server projection attaches selected dated QP after local and remote rank observations join',()=>{
 const source=readFileSync(new URL('./server/state/build.ts',import.meta.url),'utf8'),start=source.indexOf('    const local = new Set(bots.map');
 const code=new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(start,source.indexOf('    bots.sort(rowOrder);',start)));
 const server='rs-sdk-demo.fly.dev',local={...bot('Local'),guildFacts:{varps:{qp:55}},ranksAt:now-2000,ranks:[{board:'Quest Points',level:50}]};
 const bots:any[]=[local,{...bot('Practice'),practice:true,guildFacts:{varps:{qp:999}}}];
 const snapshots=[{side:'cloud',at:now,accounts:[{name:'Remote',server,at:now-100,guildFacts:{varps:{qp:35}}}]}];
 const ranks=new Map([['Remote',{at:now-2000,rows:[{board:'Quest Points',level:30}]}]]);
 const run=new Function('bots','snapshots','ranks','now','remoteBots','questPointObservation','healthObservation',
  `const roster=new Map(),firstSeen=new Map(),ironmanByAccount=new Map(),side='local',FILES={fleet:'fleet'},join=(...parts)=>parts.join('/'),fleetList=()=>[],ownerOf=()=>undefined,rankDelta=()=>({}),valueRanks=()=>[];${code};return bots;`);
 const projected=run(bots,snapshots,ranks,now,remoteBots,questPointObservation,healthObservation);
 expect(projected.find((b:any)=>b.name==='Local').questPoints).toEqual({points:55,at:local.at,source:'status'});
 expect(projected.find((b:any)=>b.name==='Remote').questPoints).toEqual({points:35,at:now-100,source:'status'});
 expect(projected.find((b:any)=>b.name==='Practice').questPoints).toBeNull();
});
test('kit coverage uses exact IDs even when variants share a display name',()=>{
 const i=inputs();
 i.requirements=[{item:'black dragonhide body',itemId:2503,count:1}];
 i.items=[{id:2501,name:'Dragonhide body'},{id:2503,name:'Dragonhide body'}];
 const b={...bot(),bank:[{id:2501,name:'Dragonhide body',count:4}]};
 expect(goalProgress(state([b]),i)[1]!.metric).toBe('0/1');
 b.bank[0]!.id=2503;
 expect(goalProgress(state([b]),i)[1]!.metric).toBe('1/1');
});
test('supply coverage uses resolved IDs and recent owned banks; missing stock is not an unknown item',()=>{
 const s=state(),g=goalProgress(s,inputs());expect(g[1]!.metric).toBe('1/2');
 expect(g[1]!.rows.find(r=>r.label==='Bronze sword')?.value).toBe('0/1 recent · 0 old');
 expect(g[1]!.blocker).toContain('0 input IDs unresolved');
 s.bots[0].bankAt=now-300001;expect(goalProgress(s,inputs())[1]!.metric).toBe('0/2');
 s.bots[0].bankAt=now+1;expect(goalProgress(s,inputs())[1]!.rows.find(r=>r.label==='Feathers')?.value).toBe('0/100 recent · 0 old');
 const foreign=[{...bot(),practice:true},{...bot('Main'),reserved:true},{...bot('Local'),server:'localhost:8888'}];expect(goalProgress(state(foreign),inputs())[1]!.metric).toBe('0/2');
});
test('catalog completeness, account skill progress and unlock proof are distinct',()=>{
 const i=inputs();i.receipts.guildPractice={ok:true,code:0,assetCheck:true,result:{gained:6,bankAfter:{at:now-1000}}};i.receipts.guildLive={at:now-500,ok:false,baseline:{ok:true}};
 const g=goalProgress(state(),i)[2]!;expect(g.metric).toBe('1/19 at 99');
 expect(g.rows.find(r=>r.label==='Reward extract')?.value).toBe('1/2 · 1/3 QP');
 expect(g.rows.find(r=>r.label==='Guild chain · live')?.value).toBe('failed / stopped');
 expect(g.rows.find(r=>r.label==='Guild chain · practice')?.value).toContain('cloned inputs');
 expect(g.blocker).toContain('0/1 account journals observed');
});
test('failed or future receipt cannot supply a completed delivery or output rate',()=>{
 const i=inputs();i.receipts.delivery={at:now-1000,ok:true,result:{ok:true,results:[{name:'Worker',target:50,result:{incoming:50}}]},after:[{...bot(),bank:[{id:333,count:50}]}]};
 i.receipts.production={at:now-1000,status:{...bot(),result:'ok banked=100'},logTail:['RESULT ok banked=100 ticks=20 eaten=2 died=false','LOGOUT logged-out']};
 let g=goalProgress(state(),i);expect(g[0]!.metric).toBe('50 fish');expect(g[5]!.metric).toBe('5 c/t');expect(g[5]!.blocker).toContain('Net-cost');expect(g[0]!.next).toContain('After resume');
 i.receipts.delivery.after=[{...bot('Other'),bank:[{id:333,count:50}]}];expect(goalProgress(state([bot(),bot('Other')]),i)[0]!.metric).toBe('No proof');
 i.receipts.apron={at:now-1000,ok:true,assetCheck:true,code:0,after:bot(),result:{bank:{items:{}}}};expect(()=>goalProgress(state(),i)).not.toThrow();
 i.receipts.apron.result.bank.items=[null];i.receipts.delivery.after=[{...bot(),bank:[null]}];expect(()=>goalProgress(state(),i)).not.toThrow();
 i.receipts.delivery.ok=false;i.receipts.production.at=now+1;g=goalProgress(state(),i);expect(g[0]!.metric).toBe('No proof');expect(g[5]!.metric).toBe('Unknown');
 i.receipts.delivery.result.results=[null];expect(()=>goalProgress(state(),i)).not.toThrow();
});
test('specialist selection excludes stale, future, main and practice ranks; model is not live progress',()=>{
 const s=state([{...bot(),ranksAt:now-1000,ranks:[{board:'Mining',rank:12,level:99}]},{...bot('Old'),ranksAt:1,ranks:[{board:'Mining',rank:1,level:99}]},{...bot('Future'),ranksAt:now+1,ranks:[{board:'Mining',rank:1,level:99}]}]);
 s.race={wins:1,unmeasured:9,sourceAt:now-5000,rows:[{id:'overall',deadline:100,real:{finish:125,slack:-25}}]};
 const g=goalProgress(s,inputs());expect(g[3]!.metric).toBe('0 #1');expect(g[3]!.next).toContain('Worker');expect(g[3]!.next).toContain('#12');expect(g[4]!.metric).toBe('25 late');
});

test('catalog aliases resolve real coins and strung bows without counting lookalikes',()=>{
 const i=inputs();i.requirements=[{item:'coins',count:10},{item:'magic shortbow',count:1}];i.items=[{id:617,name:'Coins',debugname:'fake_coins'},{id:995,name:'Coins',debugname:'coins'},{id:72,name:'Magic shortbow',debugname:'unstrung_magic_shortbow'},{id:861,name:'Magic shortbow',debugname:'magic_shortbow'}];
 const b={...bot(),bank:[{id:617,count:100},{id:72,count:1}]};expect(goalProgress(state([b]),i)[1]!.metric).toBe('0/2');b.bank=[{id:995,count:10},{id:861,count:1}];expect(goalProgress(state([b]),i)[1]!.metric).toBe('2/2');
 const malformed={...i,items:null,quests:{},questConstants:null} as any;expect(()=>goalProgress(state(),malformed)).not.toThrow();expect(goalProgress(state(),malformed)[2]!.blocker).toContain('Quest source unavailable');
});

test('owner columns and operational lanes preserve the six dashboard goal targets and positions',()=>{
 const titles=['Main Overall','Coverage','Specialist hiscores','Wealth / logistics / GE','Gear / collection','Efficiency / visibility'];
 const legacy='## Lanes\n| Lane | Target | Next |\n|---|---|---|\n'+titles.map(t=>`| ${t} | target ${t} | next ${t} |`).join('\n');
 const named='## Lanes\n| Lane | Owner | Target | Next |\n|---|---|---|---|\n| Autopilot | Claude cloud | automate jobs | planner |\n'+[...titles].reverse().map(t=>`| ${t} | worker | target ${t} | next ${t} |`).join('\n');
 expect(goalPlan(named).lanes.map(({owner,...row})=>row)).toEqual(goalPlan(legacy).lanes);expect(goalPlan(named).available).toBe(true);
 expect(goalPlan(named).lanes[2]).toEqual({title:'Specialist hiscores',target:'target Specialist hiscores',next:'next Specialist hiscores',owner:'worker'});
});

test('a value-board rank counts by its own read time, not the skill page time',()=>{
 const old={...bot(),ranksAt:now-1000,ranks:[{board:'Equipment',rank:1,level:0,at:now-700000}]};
 expect(goalProgress(state([old]),inputs())[3]!.metric).toBe('Unknown');
 const fresh={...bot(),ranksAt:1,ranks:[{board:'Equipment',rank:1,level:0,at:now-1000}]};
 expect(goalProgress(state([fresh]),inputs())[3]!.metric).toBe('1 #1');
});
