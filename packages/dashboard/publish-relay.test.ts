import {describe,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {boardIdOf,ironmanBoards} from '../planner/src/ironman-hiscores';
import {controlView,publicRace,publicView,trimState,withSides,WHY_LIMIT,FINISHED_KEEP,IDLE_TICKS,stateWarm} from './publish-relay';
import {buildItemPrices} from './item-prices';
import {buildItemExamine,projectItemExamine} from './item-examine';
import {questPointObservation} from './goals';

const MAIN='Haggis';

const state=()=>({now:1,bots:[
  {name:'CoinCock',env:{target:null},sessionAttemptId:'1-2',workRevision:'abc',inputs:{},coordinatorRunId:null,bank:[{name:'Coins',count:5}],pos:{x:1,z:2},reserved:false},
  {name:MAIN,reserved:true,bank:[],env:{}},
 ],coordination:{available:true,tasks:[{id:'t1',why:'w'.repeat(1000),detail:'d'.repeat(1000),status:'pending'}]},
 sys:{freeGB:5,procs:[{pid:1,script:'swarm.ts'}]},vault:{coins:9},collection:{items:[]},economy:{supplies:[{name:'Lobster',ask:100}],pricesAt:7,goldPerTick:3,farmers:[{name:'CoinCock'}],trend:[1]},requests:{open:[{id:'1',request:'owner words'}]},race:{rows:[]},gates:{go:false},
 fleetSides:{sides:[{side:'cloud',at:1,late:false,accounts:[{name:'TossTheCaber',at:1,total:40,coins:900},{name:MAIN,at:1,total:1,coins:1}]}],orders:[{from:'BowBeforeMe',to:'Shaftsinker',item:'Air talisman',count:1}]},
 roster:[['Zezima',1,2,0,99],[MAIN,3,4,0,3]],rivals:[{board:'Attack',at:1,ours:{rank:2,name:MAIN},rows:[{rank:1,name:'Zezima'},{rank:2,name:MAIN}]}],
 contention:[{side:'local',resource:'knight:1,2',others:['Zezima',MAIN],ours:[MAIN]}],lookups:{zezima:{name:'Zezima'},[MAIN]:{name:MAIN}},
 farms:[{label:'Money ##',names:['Money 01',MAIN]}],overtake:[{board:'Attack',account:'CoinCock'},{board:'Magic',account:MAIN}]});
const meta={nonce:'secret-nonce',goals:['wealth'],roles:['supply'],paused:false,fleetPaused:false,capabilities:[],accountHolds:[{name:'AFKnight',owner:'other'}],requests:[{id:'r1',action:'plan',at:1,status:'plan-requested'}]};

describe('hosted views',()=>{
 test('trimState caps task texts and leaves the rest',()=>{
  const t=trimState(state());
  expect(t.coordination.tasks[0].why).toHaveLength(WHY_LIMIT);
  expect(t.coordination.available).toBe(true);
  expect(trimState({bots:[]})).toEqual({bots:[]});
  const many=Array.from({length:FINISHED_KEEP+50},(_,i)=>({id:'f'+i,status:i%2?'failed':'succeeded',finishedAt:i}));
  const kept=trimState({coordination:{tasks:[{id:'p',status:'pending'},...many,{id:'r',status:'running'}]}}).coordination.tasks;
  expect(kept).toHaveLength(FINISHED_KEEP+2);
  expect(kept.slice(0,2).map((t:any)=>t.id)).toEqual(['p','r']);
  expect(kept[2].id).toBe('f'+(FINISHED_KEEP+49));

  const shared={available:true,tasks:[{id:'p',why:'w'.repeat(1000),detail:'d'.repeat(1000),status:'pending'},...many]};
  const aliased=trimState({coordination:shared,brain:shared});
  expect(aliased.coordination.tasks).toHaveLength(FINISHED_KEEP+1);
  expect(aliased.brain.tasks).toHaveLength(FINISHED_KEEP+1);
  expect(aliased.brain.tasks[0].why).toHaveLength(WHY_LIMIT);
  expect(aliased.brain).toBe(aliased.coordination);

  const separate=trimState({coordination:{tasks:[{id:'c1',why:'c'.repeat(1000),status:'pending'}]},brain:{tasks:[{id:'b1',why:'b'.repeat(1000),status:'pending'},...many]}});
  expect(separate.coordination.tasks[0].why).toHaveLength(WHY_LIMIT);
  expect(separate.brain.tasks).toHaveLength(FINISHED_KEEP+1);
  expect(separate.brain.tasks[0].why).toHaveLength(WHY_LIMIT);
 });
 test('control keeps every bot and holding, names the main account verbatim and carries the operator metadata without its nonce',()=>{
  const c=controlView(state(),meta);
  expect(c.requests.open[0].request).toBe('owner words');
  expect(c.bots).toHaveLength(2);expect(c.bots[1].name).toBe('Haggis');
  expect('revealName' in c).toBe(false);
  expect(c.bots[0].bank[0].count).toBe(5);
  expect(c.control).toEqual({goals:['wealth'],roles:['supply'],paused:false,fleetPaused:false,capabilities:[],accountHolds:[{name:'AFKnight',owner:'other'}],requests:meta.requests});
  expect(JSON.stringify(c)).not.toContain('secret-nonce');
  expect(controlView(state(),null).control).toBeNull();
 });
 test('public keeps the main account row like any other, drops private bot fields and the process list; keeps the map data',()=>{
  const p=publicView(state());
  expect(p.bots.map((b:any)=>b.name)).toEqual(['CoinCock','Haggis']);expect('reserved' in p.bots[1]).toBe(false);
  for(const f of ['env','sessionAttemptId','workRevision','inputs','coordinatorRunId','bank','bankAt'])expect(f in p.bots[0]).toBe(false);
  expect('pos' in p.bots[0]).toBe(false);
  expect(p.economy).toEqual({supplies:[{name:'Lobster',ask:100}],pricesAt:7,itemValues:{},itemExamine:{},goldPerTick:0,farmers:[],trend:[]});
  // Everything outside the whitelist is absent: banks, the plan, host resources, scripts, pull requests.
  for(const k of ['vault','collection','sys','race','gates','requests','objectives','scripts','prs','capacity','swarm','scoreboard','overtake'])expect(k in p).toBe(false);
  expect(p.coordination.tasks).toEqual([]);expect(p.coordination.available).toBe(true);expect(JSON.stringify(p)).not.toContain('w'.repeat(50));
  expect(JSON.stringify(p)).not.toContain('owner words');
  expect(p.fleetSides.sides[0].accounts).toEqual([{name:'TossTheCaber',at:1,total:40},{name:'Haggis',at:1,total:1}]);
  // Orders between our own accounts are the owner's logistics.
  expect('orders' in p.fleetSides).toBe(false);
  // The main account is a fleet account: its positions go as every fleet account's do.
  expect(p.roster).toEqual([['Zezima',1,2,0,99]]);expect(p.rivals[0].ours).toEqual({rank:2,name:'Haggis'});
  expect(p.rivals[0].rows).toEqual([{rank:1,name:'Zezima'},{rank:2,name:'Haggis',x:null,z:null}]);
  expect(p.contention[0].others).toEqual(['Zezima']);expect(p.contention[0].ours).toEqual([]);
  expect(p.lookups).toEqual({zezima:{name:'Zezima'},Haggis:{name:'Haggis',x:null,z:null,plane:null}});
  expect(p.farms[0].names).toEqual(['Money 01','Haggis']);
  expect(p.hosted.kind).toBe('public');
 });
 test('the main account and IronHaggis keep their names verbatim in the public and control files',()=>{
  const s={now:10,bots:[{name:'Haggis',at:5,reserved:true,skills:[{name:'Attack',level:50}]},{name:'IronHaggis',at:6,skills:[{name:'Mining',level:60}]},{name:'CoinCock',at:7,skills:[]}],
   results:[{at:1,name:'IronHaggis',ok:true,goal:'give to Haggis'}],
   boards:[{board:'Overall',top:{name:'Haggis',level:1881},best:{name:'IronHaggis',rank:2,level:1200},gap:{kind:'level',text:'-681 lvl'},kind:'skill'}],
   fleetSides:{sides:[{side:'cloud',accounts:[{name:'IronHaggis',at:1,total:9,coins:5}]}]}};
  let p:any;
  expect(()=>{p=publicView(s);}).not.toThrow();
  expect(p.bots.map((b:any)=>b.name)).toEqual(['Haggis','IronHaggis','CoinCock']);
  expect(p.results).toEqual([{at:1,name:'IronHaggis',ok:true,text:'give to Haggis'}]);
  expect(p.boards[0]).toMatchObject({top:{name:'Haggis'},best:{name:'IronHaggis'},gap:{text:'-681 lvl'}});
  expect(p.fleetSides.sides[0].accounts).toEqual([{name:'IronHaggis',at:1,total:9}]);
  const json=JSON.stringify(p);
  expect(json).not.toContain('⟦');expect(json).toContain('"IronHaggis"');expect(json).toContain('"Haggis"');
  const c=controlView(s,null);
  expect(c.bots.map((b:any)=>b.name)).toEqual(['Haggis','IronHaggis','CoinCock']);expect(JSON.stringify(c)).not.toContain('⟦');
  // A field outside the whitelist still never reaches the public file.
  expect('privateNote' in publicView({bots:[],privateNote:{note:'haggis route'},objectives:{lanes:[{next:'haggis route'}]}})).toBe(false);
 });
 test('public collector failures retain dated data with a generic warning, without the private exception',()=>{
  const now=1_000_000,raw='Error reading C:\\private\\Haggis\\status.json: secret worker details';
  const s={now,stateError:raw,bots:[{name:'Worker',at:now-5000,skills:[{name:'Attack',level:40,xp:37_224}]}],
   world:{connected:true,tickAt:now-2000},roster:[['Zezima',3200,3201,0,99]],lookups:{worker:{name:'Worker',at:now-3000,rows:[{board:'Overall',level:200}]}}};
  const p=publicView(s);
  expect(p.stateError).toBe('Fleet data could not be refreshed; showing the last snapshot.');
  expect([p.now,p.bots[0].at,p.world.tickAt,p.lookups.worker.at]).toEqual([now,now-5000,now-2000,now-3000]);
  expect(p.bots[0].skills).toEqual(s.bots[0].skills);expect(p.roster).toEqual(s.roster);expect(p.lookups.worker.rows).toEqual(s.lookups.worker.rows);
  expect(JSON.stringify(p)).not.toMatch(/private|Haggis|secret worker|status\.json/);
  expect(s.stateError).toBe(raw);
 });
 test('a recovered public collector drops its warning, and healthy falsey error states add no field',()=>{
  const s:any={now:1_000_000,bots:[],stateError:'read failed'};
  expect(publicView(s).stateError).toBeTruthy();
  for(const stateError of [undefined,null,false,0,'']){
   s.stateError=stateError;s.now+=1000;
   const p=publicView(s);expect(p).not.toHaveProperty('stateError');expect(p.now).toBe(s.now);
  }
 });
 test('public bots keep game-visible fields and lose run counters, banks and internal runtime fields',()=>{
  const b={name:'CoinCock',pos:{x:1,z:2},skills:[{name:'Attack',level:5,xp:400}],inventory:[{name:'Coins',count:9}],equipment:[],ranks:[],goal:'coins [task-1a2b] buy (607 short): 1630 bronze in the bank',currentGoal:'run-ranged-coincock-owned-band50',
   phase:'banked=15000 packCoins=5100',phaseShort:'banked 15.0K',result:'ok banked=15000',lastRes:{text:'ok banked=15000'},ledger:{coins:1},counters:{banked:15000},job:{script:'x'},planJob:{next:'y'},timeline:'xxi',role4:{coinsPerTick:3},bank:[{name:'Coins',count:1}],bankAt:1,env:{a:1}};
  const p=publicView({bots:[b],results:[{at:1,name:'CoinCock',ok:true,goal:'coins [task-9]',text:'ok banked=15000 packCoins=5100',counters:{banked:15000}}],events:[{at:1,name:'CoinCock',text:'banked 15.0K',full:'banked=15000'}]});
  expect(Object.keys(p.bots[0]).sort()).toEqual(['equipment','name','ranks','skills']);
  expect(p.results).toEqual([{at:1,name:'CoinCock',ok:true,text:'coins'}]);expect(p.events).toEqual([]);
  expect(JSON.stringify(p)).not.toMatch(/banked|packCoins|15000/);
 });
 test('a Brain goal id names its kind and its quest or item, never the account',()=>{
  const p=publicView({economy:{itemPricesById:{257:{name:'Ranarr weed',value:1}},supplies:[{id:1975,name:'Chocolate dust'}]},
   bots:[{name:'A',currentGoal:'goal:pk_army:Spitroaster'},{name:'D',goal:'campaign:Haggis:item:1975'}],
   results:['goal:pk_army:Spitroaster','goal:supply_chain:257','goal:quest_board:barcrawl','campaign:Haggis:item:1975','goal:supply_chain:99999','campaign:grindmyherb:item:42','goal:new_kind:x']
    .map((goal,i)=>({at:i+1,name:'A',ok:true,goal}))});
  expect(p.bots.map((b:any)=>[b.goal,b.currentGoal])).toEqual([[undefined,undefined],[undefined,undefined]]);
  expect(p.results.map((r:any)=>r.text)).toEqual(['PK army','supply: Ranarr weed','quest: barcrawl','campaign: Chocolate dust','supply chain','item campaign','new kind']);
  expect(JSON.stringify([p.bots,p.results])).not.toMatch(/Spitroaster|grindmyherb|Haggis/);
 });
 test('a claimed spot with no tile stays out of the public file: nothing there can draw it',()=>{
  const p=publicView({contention:[{side:'local',resource:'mystery-spot',kind:'mystery-spot',x:null,z:null,others:[],ours:[]},{side:'local',resource:'draynor-willows',kind:'draynor-willows',x:3086,z:3232,others:['Zed'],ours:[]}]});
  expect(p.contention.map((c:any)=>c.resource)).toEqual(['draynor-willows']);
 });
 test('the public queue keeps each agent and its state, not its task ids',()=>{
  const p=publicView({coordination:{available:true,fresh:true,paused:false,counts:{running:2},agents:[{name:'brain',tasks:['chain:A:campaign:Haggis:item:1519','chain:B:goal:pk_army:B'],planning:true,fresh:true,paused:false}],tasks:[{id:'t'}]}});
  expect(p.coordination).toEqual({available:true,fresh:true,paused:false,counts:{running:2},agents:[{name:'brain',planning:true,fresh:true,paused:false,running:2}],tasks:[]});
 });
 test('the end of one session of an Iron Man run is no finished speedrun, for the run account and for its partner',()=>{
  const goal='Official Iron Man multi-hiscore speedrun, fresh run alongside NotHaggis',row=(name:string,ok:boolean,goal:string,at=1)=>({at,name,ok,goal,text:'ok done'});
  const p=publicView({bots:[],results:[row('HaggisNew',true,goal+' [task-1a2b]'),row('ThirdLeg',true,goal),row('haggisbtw',true,'another goal'),row('ThirdLeg',true,'sharks for the bank',2),row('HaggisNew',false,goal,3),row('ThirdLeg',true,'',4),row('HaggisAgain',true,'',5)]});
  expect(p.results).toEqual([{at:2,name:'ThirdLeg',ok:true,text:'sharks for the bank'},{at:3,name:'HaggisNew',ok:false,text:goal},{at:4,name:'ThirdLeg',ok:true,text:''}]);
 });
 test('a specialist run id reads as the skill specialist, not as the account name',()=>{
  const p=publicView({bots:[{name:'NockAndLoad'},{name:'Mineshafted'}],results:[{at:1,name:'NockAndLoad',ok:true,goal:'run-nockandload-fletching-specialist-1795166115412 [task-1a2b]'},{at:2,name:'Mineshafted',ok:true,goal:'run-mineshafted-mining-specialist-1795166115999'}]});
  expect(p.results.map((r:any)=>r.text)).toEqual(['Fletching specialist','Mining specialist']);
 });
});

describe('the public race',()=>{
 const BOARDS=['overall','attack','defence','strength','hitpoints','ranged','prayer','magic','cooking','woodcutting','fletching','fishing','firemaking','crafting','smithing','mining','herblore','agility','thieving','slayer','runecraft','questpoints'];
 // Every field that a private race holds (packages/planner/src/race-splits.ts), and one unknown field at each level.
 // The forecasts of the skills are 9,0xx, the current ticks of a stage 8,0xx, the owner's numbers 7,0xx: no such number may travel.
 const split=(id:string,state:string,ticks:number|null)=>({id,label:'Secret label',state,ticks,delta:-7001,rank:3,leader:{name:'SecretLeader',ticks:7002,done:true},extra:'SecretSplit'});
 const run=(state:string,splits:any[])=>({account:'Racer',state,note:'SecretNote',clock:5000,stage:{row:'secret-row',title:'SecretStage',detail:'SecretDetail',place:73,of:79,ticks:8001,planned:8002,idlePct:4},next:['SecretNext'],
  splits,done:2,open:20,toBeat:-7003,score:7004,delta:7005,miss:5300,source:'SecretSource',waiting:['SecretWait'],extra:'SecretRun'});
 // The owner's list stands in the order of the forecast: the last board of the hiscores is the next to close here.
 const open=(ids:string[])=>ids.map((id,i)=>split(id,i?'open':'next',id==='overall'?238_070:9000+i));
 const race=(state='playing'):any=>({at:1000,snapshotAt:7007,target:{name:'SecretTarget',ticks:280_859,extra:'SecretTarget2'},second:{name:'SecretSecond',ticks:290_525,extra:'SecretSecond2'},
  best:{account:'BestRun',score:7008,times:{...Object.fromEntries(BOARDS.map((id,i)=>[id,10_000+i])),secret:7009},extra:'SecretBest'},
  finished:[{account:'SecretOther',score:7010,times:{overall:7011}}],faults:['SecretFault'],extra:'SecretRace',
  runs:[run(state,[split('attack','done',900),split('questpoints','done',1200),...open(BOARDS.filter(id=>!['attack','questpoints'].includes(id)).reverse())])]});
 test('it holds the account, its state, the clock, the closed boards, the Overall forecast, our best run and the ticks of rank 1 and rank 2, and nothing else',()=>{
  const p=publicView({...state(),splits:race()});
  expect(p.race).toEqual({at:1000,target:280_859,second:290_525,best:{account:'BestRun',times:Object.fromEntries(BOARDS.map((id,i)=>[id,10_000+i]))},
   runs:[{account:'Racer',state:'playing',clock:5000,times:{...Object.fromEntries(BOARDS.map(id=>[id,null])),attack:900,questpoints:1200},forecast:{ticks:238_070,miss:5300}}]});
  // toEqual passes over a key with no value, so the keys are read from the text that travels.
  const keys=new Set<string>();JSON.parse(JSON.stringify(p.race),(k,v)=>{if(k&&!/^\d+$/.test(k))keys.add(k);return v;});
  expect([...keys].sort()).toEqual([...BOARDS,'account','at','best','clock','forecast','miss','runs','second','state','target','ticks','times'].sort());
  expect('splits' in p).toBe(false);expect(JSON.stringify(p)).not.toMatch(/secret|\b[789]0\d\d\b/i);
 });
 test('the time that the clock of a run counts from goes out in the clock of the server, and the file keeps one clock for the rest',()=>{
  const asked=Date.now(),right=publicView({...state(),splits:race()}),slow=publicView({...state(),splits:race()},[],11_900);
  expect([right.race.at,slow.race.at]).toEqual([1000,12_900]);
  const rest=(p:any)=>({...p,race:{...p.race,at:0},hosted:{...p.hosted,at:0}});
  expect(rest(slow)).toEqual(rest(right));expect(slow.hosted.at-asked).toBeWithin(0,5000);
 });
 test('the boards stand in one fixed order, so the order of the plan does not travel',()=>{
  const [r]=publicRace(race()).runs;
  expect(Object.keys(r!.times)).toEqual(BOARDS);expect(ironmanBoards().map(b=>boardIdOf(b.category))).toEqual(BOARDS);
 });
 test('the one forecast that travels is the Overall finish of a run that still has it to do, with its usual miss',()=>{
  const forecasts=(r:any)=>publicRace(r).runs.map(x=>x.forecast);
  for(const state of ['playing','offline','held'])expect(forecasts(race(state))).toEqual([{ticks:238_070,miss:5300}]);
  expect(forecasts(race('done'))).toEqual([null]);
  const closed=race();closed.runs[0].splits.find((s:any)=>s.id==='overall').state='done';
  expect(forecasts(closed)).toEqual([null]);expect(publicRace(closed).runs[0]!.times.overall).toBe(238_070);
  const early=race();early.runs[0].miss=null;expect(forecasts(early)).toEqual([{ticks:238_070,miss:null}]);
  early.runs[0].splits.find((s:any)=>s.id==='overall').ticks=null;expect(forecasts(early)).toEqual([null]);
 });
 test('a held run and a run that is offline are both waiting, and a run with no best run and no target still travels',()=>{
  expect(['playing','offline','held','done'].map(s=>publicRace(race(s)).runs[0]!.state)).toEqual(['playing','waiting','waiting','done']);
  expect(publicRace({...race(),target:null,second:null,best:null,runs:[]})).toEqual({at:1000,target:null,second:null,best:null,runs:[]});
  expect('race' in publicView({...state(),splits:null})).toBe(false);
 });
});

describe('withSides',()=>{
 test('each bot names its side; unlisted accounts are local; other state is untouched',()=>{
  const s=withSides({now:1,bots:[{name:'CoinCock'},{name:'CloudBot'}]},new Map([['cloudbot',{side:'cloud'}]]));
  expect(s.bots.map((b:any)=>b.side)).toEqual(['local','cloud']);
  expect(s.now).toBe(1);
  expect(withSides({bots:null},new Map())).toEqual({bots:null});
 });
 test('a remote row keeps its snapshot side when fleet/owners.json does not list it',()=>{
  const s=withSides({bots:[{name:'NewCloud',remote:true,side:'claude-cloud-3'},{name:'CoinCock',side:'cloud'}]},new Map());
  expect(s.bots.map((b:any)=>b.side)).toEqual(['claude-cloud-3','local']);
 });
});

test('public item values cover only what public bots wear: packs and banks stay with the owner',()=>{
 const p=publicView({bots:[{name:'CoinCock',inventory:[{name:'Lobster',count:2}],equipment:[{name:'Bronze axe'}],bank:[{name:'Rune bar',count:9}]}],
  economy:{supplies:[],pricesAt:1,itemValues:{Lobster:150,'Bronze axe':16,'Rune bar':5000},itemExamine:{Lobster:'This looks tasty.','Bronze axe':'A woodcutter\'s axe.','Rune bar':'A bar of rune.'}}});
 expect(p.economy.itemValues).toEqual({'Bronze axe':16});expect(p.economy.itemExamine).toEqual({'Bronze axe':'A woodcutter\'s axe.'});
});

test('fleet display names with spaces never place the account in public data',()=>{
 const state={now:10,bots:[{name:'A_Test'}],roster:[['A Test',1,2],['ATest',3,4]],
  rivals:[{rows:[{name:'a test',x:1,z:2}]}],lookups:{'a test':{x:1,z:2,wild:12}}};
 const p=publicView(state);
 expect(p.roster).toEqual([['ATest',3,4]]);
 expect(p.rivals[0].rows[0]).toMatchObject({x:null,z:null});
 expect(p.lookups['a test']).toEqual({x:null,z:null,plane:null});
});

test('no list of the public file places a fleet account: roster, board rows, claimed spots and lookups',()=>{
 // Tiles that only fleet accounts stand on; a rival stands on 3001,3002.
 const s:any={now:10,
  bots:[{name:'Worker',at:5,skills:[{name:'Mining',level:40}]},{name:'Practiceone',practice:true,at:5,skills:[]}],
  fleetSides:{sides:[{side:'cloud',accounts:[{name:'CloudOne',at:1,total:40}]}]},
  roster:[['Worker',3101,3102,0,40],['practiceone',3111,3112,0,3],['CloudOne',3121,3122,0,50],['Zezima',3001,3002,0,99]],
  rivals:[{board:'Mining',at:1,ours:{rank:2,name:'Worker'},rows:[{rank:1,name:'Zezima',fleet:false,online:true,x:3001,z:3002},{rank:2,name:'Worker',fleet:true,online:true,x:3101,z:3102},{rank:3,name:'CloudOne',fleet:false,online:true,x:3121,z:3122}]}],
  contention:[{side:'local',resource:'knight:2582,3297',kind:'knight',x:2582,z:3297,others:['Zezima','CloudOne'],ours:['Worker']}],
  lookups:{worker:{name:'Worker',online:true,x:3101,z:3102,plane:0,wild:{wild:5}},zezima:{name:'Zezima',online:true,x:3001,z:3002,plane:0}},
 };
 const p=publicView(s);
 expect(p.hosted.at).toBeNumber();
 const text=JSON.stringify({...p,hosted:{...p.hosted,at:0}});
 for(const tile of ['3101','3102','3111','3112','3121','3122'])expect(text).not.toContain(tile);
 expect(p.roster).toEqual([['Zezima',3001,3002,0,99]]);
 expect(p.rivals[0].rows.map((r:any)=>[r.name,r.x,r.z])).toEqual([['Zezima',3001,3002],['Worker',null,null],['CloudOne',null,null]]);
 expect(p.contention[0]).toMatchObject({x:2582,z:3297,others:['Zezima'],ours:[]});
 expect(p.lookups.worker).toEqual({name:'Worker',online:true,x:null,z:null,plane:null});
 expect(p.lookups.zezima).toEqual(s.lookups.zezima);
});

test('public bots carry no position, pack or goal fields',()=>{
 const stripped=['pos','live','ground','inventory','goal','currentGoal','goalSkill','goalLevel','goalNow','goalXp','xpLeft','eta'];
 const bot:any={name:'Worker',at:5,skills:[{name:'Mining',level:40,xp:37_224}],equipment:[{id:1275,name:'Rune pickaxe'}],
  pos:{x:3200,z:3201,level:0},live:{x:3200,z:3201,level:0,combat:3,seen:4},ground:[[3200,3201,0,436,1]],inventory:[{id:436,name:'Copper ore',count:27}],
  goal:'mine copper',currentGoal:'goal:supply_chain:436',goalSkill:'Mining',goalLevel:60,goalNow:40,goalXp:37_224,xpLeft:1000,eta:'1h',
  xpPerHour:20_000,rateSkill:'Mining',training:true,action:'xp'};
 const p=publicView({now:10,bots:[bot,{...bot,name:'Remote',remote:true,side:'cloud'}],icons:{'Copper ore':436,'Rune pickaxe':1275}});
 expect(p.bots).toHaveLength(2);
 for(const row of p.bots){
  for(const k of stripped)expect(Object.hasOwn(row,k)).toBe(false);
  expect(row.skills).toEqual(bot.skills);expect(row.equipment).toEqual(bot.equipment);
 }
 expect(Object.keys(p.icons)).toEqual(['Rune pickaxe']);
 expect(JSON.stringify(p.bots)).not.toMatch(/3201|Copper ore|mine copper|supply_chain/);
});

test('one still tick does not make an account idle on the public page: the tick statistics decide, as for the owner',()=>{
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
 expect(html).toContain(`const IDLE_TICKS=${IDLE_TICKS};`);
 const word=new Function(`const IDLE_TICKS=${IDLE_TICKS};${html.split('\n').find(l=>l.includes('const st=b=>'))!.trim()};return b=>st(b)[1];`)();
 const row=(action:string|null,still?:number)=>({name:'Worker',at:5,fresh:true,inWorld:true,operation:'observed',action,...(still===undefined?{}:{tickStats:{currentStandStill:still}})});
 for(const [action,still,says] of [['idle',1,'playing'],['idle',IDLE_TICKS-1,'playing'],['idle',IDLE_TICKS,'idle'],['idle',undefined,'idle'],['move',0,'playing'],[null,undefined,'playing']] as const){
  const bot=row(action,still),shown=publicView({now:10,bots:[bot]}).bots[0];
  expect([word(bot),word(shown)]).toEqual([says,says]);
  // The statistics themselves stay with the owner.
  expect('tickStats' in shown).toBe(false);
 }
});

test('public examine facts retain exact carried IDs without selecting hidden same-name bank or practice descriptions',()=>{
 const catalogue=new Map([[2399,{name:'Key',desc:'Wizard key.'}],[2400,{name:'Key',desc:'Captain key.'}],
  [2401,{name:'Key',desc:'Drain key.'}],[1,{name:'Safe',desc:'Shared description.'}],[2,{name:'Safe',desc:'Shared description.'}]]);
 const examines=projectItemExamine(buildItemExamine(catalogue),[2399,2400,2401,1,2].map(id=>({id,name:catalogue.get(id)!.name})));
 const p=publicView({bots:[{name:'Worker',equipment:[{id:2399,name:'Key'},{id:1,name:'Safe'}],bank:[{id:2400,name:'Key'},{id:2,name:'Safe'}]},
  {name:'Testworker',practice:true,equipment:[{id:2401,name:'Key'}]}],economy:{...examines}});
 expect(p.economy.itemExamineById).toEqual({2399:'Wizard key.',1:'Shared description.'});
 expect(p.economy.itemExamineByName).toEqual({safe:'Shared description.'});
 expect(JSON.stringify(p.economy)).not.toContain('Captain key.');expect(JSON.stringify(p.economy)).not.toContain('Drain key.');
 const unknown=publicView({bots:[{name:'Worker',equipment:[{id:999,baseId:2399,name:'Key (noted)'}]}],economy:examines});
 expect(unknown.economy.itemExamineById).toEqual({});expect(unknown.economy.itemExamineByName).toEqual({});
 const pack=publicView({bots:[{name:'Worker',inventory:[{id:2399,name:'Key'}]}],economy:examines});
 expect(pack.economy.itemExamineById).toEqual({});expect(pack.economy.itemExamineByName).toEqual({});
 const invalid=publicView({bots:[{name:'Worker',equipment:[{id:2399,name:'Key'}]}],economy:{itemExamineById:null,itemExamineByName:[]}});
 expect(invalid.economy.itemExamineById).toBeNull();expect(invalid.economy.itemExamineByName).toBeNull();
});

test('public exact prices follow visible base IDs and route supplies while aliases retain the full catalogue proof',()=>{
 const rows=[
  {id:1135,name:'Dragonhide body',basePrice:7800},{id:2503,name:'Dragonhide body',basePrice:13480},
  {id:1277,name:'Bronze sword',basePrice:26},{id:526,name:'Bones',basePrice:1},{id:561,name:'Nature rune',basePrice:180},
  {id:6,name:'Ring',basePrice:1000,ask:100,bid:90},{id:7,name:'Ring',basePrice:1000,ask:500,bid:90},
  {id:10,name:'Bank only',basePrice:10},{id:11,name:'Main worn',basePrice:11},
  {id:12,name:'Practice only',basePrice:12},{id:13,name:'Reserved only',basePrice:13},
 ];
 const prices=buildItemPrices(rows,rows);
 const p=publicView({bots:[
  {name:'Worker',equipment:[{id:1136,baseId:1135,name:'Dragonhide body (noted)'},{id:6,name:'Ring'},{id:1277,name:'Bronze sword'}],inventory:[{id:526,name:'Bones'}],ground:[[3200,3201,0,526,2]],bank:[{id:2503,name:'Dragonhide body'},{id:7,name:'Ring'},{id:10,name:'Bank only'}]},
  {name:MAIN,equipment:[{id:11,name:'Main worn'}]},
  {name:'Testworker',practice:true,equipment:[{id:12,name:'Practice only'}]},
  {name:'Heldworker',reserved:true,equipment:[{id:13,name:'Reserved only'}]},
 ],economy:{supplies:[{id:561,name:'Nature rune'}],itemPricesById:prices.byId,itemPricesByName:prices.byName}});
 expect(Object.keys(p.economy.itemPricesById).sort()).toEqual(['11','1135','1277','13','561','6']);
 expect(p.economy.itemPricesById[1135]).toEqual({name:'Dragonhide body',value:7800,ask:null,bid:null});
 expect(p.economy.itemPricesById[1136]).toBeUndefined();
 expect(Object.keys(p.economy.itemPricesByName).sort()).toEqual(['bronze sword','main worn','nature rune','reserved only','ring']);
 expect(p.economy.itemPricesByName.ring).toEqual({name:'Ring',value:1000,ask:null,bid:90});
 expect(p.economy.itemPricesByName['dragonhide body']).toBeUndefined();
 for(const word of ['Bank only','Practice only','Bones'])expect(JSON.stringify(p)).not.toContain(word);
 expect(p.bots.map((b:any)=>b.name)).toEqual(['Worker','Haggis','Heldworker']);expect('bank'in p.bots[0]).toBe(false);
});

test('a reserved account, the main account included, stays public without the reserved flag',()=>{
 const p=publicView({bots:[{name:'Worker'},{name:'Specialist',reserved:true,skills:[{name:'Ranged',level:99}]},{name:MAIN,reserved:true}]});
 expect(p.bots.map((b:any)=>b.name)).toEqual(['Worker','Specialist','Haggis']);
 expect('reserved' in p.bots[1]).toBe(false);expect('reserved' in p.bots[2]).toBe(false);expect(p.bots[1].skills).toEqual([{name:'Ranged',level:99}]);
});

test('public floor items near a bot carry its tile, so they add no rows and no prices',()=>{
 const rows=[{id:954,name:'Rope',basePrice:18},{id:1135,name:'Dragonhide body',basePrice:7800}];
 const prices=buildItemPrices(rows,rows);
 const ground=[[3200,3201,0,954,1],{id:1136,baseId:1135,name:'Dragonhide body (noted)'}];
 const p=publicView({bots:[{name:'Worker',ground}],economy:{itemPricesById:prices.byId,itemPricesByName:prices.byName}});
 expect(Object.hasOwn(p.bots[0],'ground')).toBe(false);
 expect(p.economy.itemPricesById).toEqual({});expect(p.economy.itemPricesByName).toEqual({});
});

test('public price tables whitelist valid values and exact keys without deriving aliases',()=>{
 const row={name:'Visible',value:0,ask:25,bid:20,bankCount:9000,account:'private owner',futureField:{stock:12}};
 const p=publicView({bots:[{name:'Worker',equipment:[{id:1,name:'Visible'},{id:2,name:'Bad value'},{id:3,name:'Bad name'},{id:4,name:'Quotes'},{id:5,name:'Alias absent'},{id:6,name:'Miskeyed'}]}],economy:{
  itemPricesById:{1:row,2:{...row,value:Infinity},3:{...row,name:''},4:{...row,name:'Quotes',ask:'25',bid:-1},5:{...row,name:'Alias absent'},'06':{...row,name:'Miskeyed'}},
  itemPricesByName:{visible:row,'Bad value':{...row,name:'Bad value'},'bad name':{...row,name:'Bad name',value:-1},miskeyed:{...row,name:'Bank only'},quotes:{...row,name:'Quotes',value:2,ask:NaN,bid:1.5}},
 }});
 expect(p.economy.itemPricesById).toEqual({1:{name:'Visible',value:0,ask:25,bid:20},4:{name:'Quotes',value:0,ask:null,bid:null},5:{name:'Alias absent',value:0,ask:25,bid:20}});
 expect(p.economy.itemPricesByName).toEqual({visible:{name:'Visible',value:0,ask:25,bid:20},quotes:{name:'Quotes',value:2,ask:null,bid:null}});
 expect(JSON.stringify(p)).not.toMatch(/bankCount|private owner|futureField|Bank only/);
});

test('public omitted price maps stay omitted while explicit unknown and empty maps remain authoritative',()=>{
 const bots=[{name:'Worker',equipment:[{id:995,name:'Coins'},{id:1,name:'Visible'}]}],economy={itemValues:{Coins:1,Visible:2}};
 const old=publicView({bots,economy}).economy;
 expect(Object.hasOwn(old,'itemPricesById')).toBe(false);expect(Object.hasOwn(old,'itemPricesByName')).toBe(false);
 expect(old.itemValues).toEqual({Coins:1,Visible:2});
 for(const unknown of [null,undefined,'unknown',[]]){
  const current=publicView({bots,economy:{...economy,itemPricesById:unknown,itemPricesByName:unknown}}).economy;
  expect(Object.hasOwn(current,'itemPricesById')).toBe(true);expect(current.itemPricesById).toBeNull();
  expect(Object.hasOwn(current,'itemPricesByName')).toBe(true);expect(current.itemPricesByName).toBeNull();
 }
 const empty=publicView({bots,economy:{...economy,itemPricesById:{},itemPricesByName:{}}}).economy;
 expect(empty.itemPricesById).toEqual({});expect(empty.itemPricesByName).toEqual({});
 const one=publicView({bots,economy:{...economy,itemPricesById:null}}).economy;
 expect(one.itemPricesById).toBeNull();expect(Object.hasOwn(one,'itemPricesByName')).toBe(false);
});

test('public health and selected quest points keep source dates and drop raw guild facts and extra fields',()=>{
 const now=1_000_000,at=now-100,hpAt=now-1000;
 const bot:any={name:'Worker',server:'rs-sdk-demo.fly.dev',at,hpAt,hp:{now:0,max:20},guildFacts:{varps:{qp:0,privateFlag:999}},ranksAt:now-1000,ranks:[{board:'Quest Points',level:50,rank:3}],live:{seen:now},snapshotAt:now};
 bot.questPoints={...questPointObservation(bot,now),bankCount:9000,guildFacts:bot.guildFacts};
 const p=publicView({now,bots:[bot]});
 expect(p.bots[0].hp).toEqual({now:0,max:20});expect(p.bots[0].hpAt).toBe(hpAt);
 expect(p.bots[0].questPoints).toEqual({points:0,at,source:'status'});
 expect('guildFacts'in p.bots[0]).toBe(false);expect(JSON.stringify(p)).not.toMatch(/privateFlag|bankCount/);
 const newer={points:60,at:now-1,source:'hiscores',privateField:12};
 expect(publicView({now,bots:[{...bot,questPoints:newer}]}).bots[0].questPoints).toEqual({points:60,at:now-1,source:'hiscores'});
});

test('public explicit unknown health and quest points cannot borrow heartbeat dates or legacy observations',()=>{
 const now=1_000_000,at=now-100,bot={name:'Worker',at,hp:{now:1,max:20},live:{seen:now},snapshotAt:now,guildFacts:{varps:{qp:55}},ranksAt:now-1,ranks:[{board:'Quest Points',level:55}]};
 for(const hpAt of [null,undefined,0,-1,'999900',NaN,Infinity,at+1,now+1]){
  const row=publicView({now,bots:[{...bot,hpAt}]}).bots[0];
  expect(Object.hasOwn(row,'hpAt')).toBe(true);expect(row.hpAt).toBeNull();
 }
 for(const questPoints of [null,undefined,{points:-1,at,source:'status'},{points:1.5,at,source:'status'},
  {points:'55',at,source:'status'},{points:Number.MAX_SAFE_INTEGER+1,at,source:'status'},
  {points:55,at:null,source:'status'},{points:55,at:now+1,source:'status'},{points:55,at,source:'guild'}]){
  const row=publicView({now,bots:[{...bot,questPoints}]}).bots[0];
  expect(Object.hasOwn(row,'questPoints')).toBe(true);expect(row.questPoints).toBeNull();
 }
 const legacy=publicView({now,bots:[bot]}).bots[0];
 expect(Object.hasOwn(legacy,'hpAt')).toBe(false);expect(Object.hasOwn(legacy,'questPoints')).toBe(false);
});

test('a state is warm once the server has read the market, the board tops and the ranks of most accounts that played',()=>{
 expect(stateWarm({rivals:[],economy:{pricesAt:1}})).toBe(false);
 expect(stateWarm({rivals:[{board:'Overall'}],economy:{pricesAt:null}})).toBe(false);
 // The server's value before its first market read.
 expect(stateWarm({rivals:[{board:'Overall'}],economy:{pricesAt:0}})).toBe(false);
 expect(stateWarm({rivals:[{board:'Overall'}],economy:{pricesAt:1}})).toBe(true);
 const bots=(read:number)=>Array.from({length:106},(_,i)=>({name:'Bot'+i,at:5,ranksAt:i<read?9:null}));
 // An account that never played and a practice bot have no ranks to wait for.
 const others=[{name:'New',at:0,ranksAt:null},...Array.from({length:40},(_,i)=>({name:'fl'+i,at:5,practice:true,ranksAt:null}))];
 expect(stateWarm({rivals:[{board:'Overall'}],economy:{pricesAt:1},bots:[...bots(41),...others]})).toBe(false);
 expect(stateWarm({rivals:[{board:'Overall'}],economy:{pricesAt:1},bots:[...bots(100),...others]})).toBe(true);
});

test('practice bots and their runs stay with the owner; script file goals read as words',()=>{
 const p=publicView({bots:[{name:'CoinCock',goal:'magic-order.ts'},{name:'flmagexzky12',practice:true,goal:'magic-order.ts'}],
  results:[{at:1,name:'CoinCock',ok:true,goal:'smelt-bars.ts'},{at:2,name:'flmagexzky12',ok:false,practice:true,goal:'magic-order.ts'}]});
 expect(p.bots.map((b:any)=>b.name)).toEqual(['CoinCock']);expect(Object.hasOwn(p.bots[0],'goal')).toBe(false);
 expect(p.results).toEqual([{at:1,name:'CoinCock',ok:true,text:'smelt bars'}]);
});

test('the public view keeps only the icons of items it shows, and a death without the run text',()=>{
 const s:any=state();
 s.bots[0].inventory=[{name:'Lobster',count:2}];s.bots[0].equipment=[{name:'Rune scimitar'}];s.bots[0].death={at:5,text:'fail died=true coins=900'};
 s.lookups.zezima.worn=[{name:'Dragon longsword'}];
 s.icons={Lobster:1,'Rune scimitar':2,'Dragon longsword':3,'Banked thing':4};
 const p=publicView(s);
 expect(Object.keys(p.icons).sort()).toEqual(['Dragon longsword','Rune scimitar']);
 expect(p.bots[0].death).toEqual({at:5,text:'died'});
});

test('relay Views strip redundant defaults, raw collector blobs, unused vault tables and unreferenced icons while preserving UI contracts',()=>{
 const raw:any={
  now:100,
  bots:[{
   name:'CoinCock',pos:{x:1,z:2},
   skills:[{name:'Prayer',level:43,currentLevel:43,xp:51000}],
   inventory:[{id:379,baseId:379,name:'Lobster',count:2},{id:380,baseId:379,name:'Lobster',count:5}],
   equipment:[{id:1333,baseId:1333,name:'Rune scimitar',slot:3}],
   bank:[{id:995,baseId:995,name:'Coins',count:5000}],
   ranks:[{board:'Overall',rank:4,delta:0,since:null,hist:[10,4]}],
   equipmentObserved:true,practice:false,reserved:false,ground:[],action:null,eta:null,flow:null,
   inputs:{huge:true},progression:{step:1},guildFacts:{varps:{}},workRevision:9,sessionAttemptId:'s1',coordinatorRunId:'r1',doorStates:{a:1},
   progressionContext:{target:{x:3200,z:3200,level:0},prayers:[true],varps:{huge:1},style:{currentStyle:1,known:true,styles:[{index:0,name:'Accurate'},{index:1,name:'Aggressive'}]}},
  }],
  boards:[{board:'Overall',best:{board:'Overall',rank:4,hist:[10,4]}}],
  vault:{coins:5000,value:5000,countsComplete:true,items:[{id:995}],holders:{h:1},log:[{at:1}],flow:[{from:'A',to:'B',items:[{name:'Coins',count:5}]}]},
  scoreboard:{available:true,version:1,at:99,skillLevels:100,skills99:1,quests:{live:2,total:3,remaining:['Q3']},items:{held:4,total:5},done:false,remaining:['Q3'],
   metrics:{heavy:1},goals:{version:1,at:99,main:{rank:2,rankAt:98,extra:1},specialists:{rank1s:[{board:'Cooking',at:99}],targets:{big:1}},quests:{complete:2,total:3,evidence:[]},collection:{missing:[{item:'Whip',need:1}],evidence:[]},army:{maxed:1,roster:[{name:'A'}],accounts:[{big:1}]}}},
  fleetSides:{sides:[{side:'local',accounts:[]}],orders:[{id:'o1',start:10,end:20,from:'A',to:'B',item:'Coins',count:100,state:'open',late:false}]},
  race:{supplies:[{item:'Shark',need:10}]},
  icons:{Lobster:379,'Rune scimitar':1333,Coins:995,Shark:385,Whip:4151,'Unused item':999},
 };
 const ctlMeta={goals:['wealth'],capabilities:[{id:'cap',goal:'wealth',entry:'scripts/cap.ts',consumer:'c',files:['a.ts'],checks:[{id:'unit',phase:'regression',command:['bun','test'],timeoutMs:5000}]}]};

 const pub=publicView(raw);
 expect(pub.bots[0].equipment).toEqual([{id:1333,baseId:1333,name:'Rune scimitar',slot:3}]);
 expect(pub.bots[0].ranks).toEqual([{board:'Overall',rank:4}]);
 expect(pub.boards[0].best.hist).toEqual([10,4]);
 expect(pub.bots[0].skills[0].currentLevel).toBe(43);
 for(const omitted of ['equipmentObserved','practice','reserved','ground','action','eta','flow','inventory','pos'])expect(omitted in pub.bots[0]).toBe(false);

 const ctl=controlView(raw,ctlMeta);
 expect(ctl.bots[0].bank).toEqual([{id:995,name:'Coins',count:5000}]);
 expect(ctl.bots[0].ranks).toEqual([{board:'Overall',rank:4}]);
 for(const k of ['inputs','progression','guildFacts','workRevision','sessionAttemptId','coordinatorRunId','doorStates'])expect(k in ctl.bots[0]).toBe(false);
 expect(ctl.bots[0].progressionContext).toEqual({target:{x:3200,z:3200,level:0},prayers:[true],style:{currentStyle:1,known:true,styles:[{index:1,name:'Aggressive'}]}});
 expect(ctl.vault).toEqual({coins:5000,value:5000,countsComplete:true,flow:[{from:'A',to:'B',items:[{name:'Coins',count:5}]}]});
 expect('metrics'in ctl.scoreboard).toBe(false);expect('accounts'in ctl.scoreboard.goals.army).toBe(false);expect(ctl.scoreboard.goals.collection.missing).toHaveLength(1);
 expect(ctl.fleetSides.orders).toEqual([{end:20,from:'A',to:'B',item:'Coins',count:100,state:'open'}]);
 expect(ctl.control.capabilities[0].checks).toEqual([{id:'unit',phase:'regression',timeoutMs:5000}]);
 expect(Object.keys(ctl.icons).sort()).toEqual(['Coins','Lobster','Rune scimitar','Shark','Whip']);
});

test('an account with no status time and no skills (credentials only, never logged in) is not a public row',()=>{
 const p=publicView({bots:[{name:'Fresh',at:0,skills:[],role:'unknown'},{name:'Worker',at:5,skills:[]},{name:'Seen',at:0,skills:[],inWorld:true}]});
 expect(p.bots.map((b:any)=>b.name)).toEqual(['Worker','Seen']);
});

test('the main account at #1 on a board stays on the public board; goal texts keep only their headline',()=>{
 const p=publicView({
  bots:[
   {name:'Worker',goal:`help ${MAIN} smithing`,currentGoal:`supply ${MAIN} (10)`},
   {name:MAIN,skills:[{name:'Overall',level:1881,xp:99_999}]},
  ],
  results:[{at:1,name:'Worker',ok:true,goal:`deliver to ${MAIN}: 50 sharks`}],
  boards:[
   {board:'Overall',top:{name:MAIN,level:1881,time:'10h',ticks:90_000},best:{name:'Worker',rank:2,level:1200,time:'12h'},gap:{kind:'level',ahead:false,text:'-681 lvl',close:0.5},kind:'skill'},
   {board:'Attack',top:{name:'Haggis',level:99,time:'5h',ticks:45_000},best:{name:'Worker',rank:2,level:90,time:'6h'},gap:{kind:'level',ahead:false,text:'-9 lvl',close:0.7},kind:'skill'},
   {board:'Mining',top:{name:'Rival1',level:99,time:'4h',ticks:36_000},best:{name:'Worker',rank:2,level:95,time:'5h'},gap:{kind:'level',ahead:false,text:'-4 lvl',close:0.7},kind:'skill'},
  ],
 });
 expect(p.boards[0]).toMatchObject({board:'Overall',top:{name:'Haggis',level:1881},gap:{text:'-681 lvl'}});
 expect(p.boards[1]).toMatchObject({board:'Attack',top:{name:'Haggis',level:99},gap:{text:'-9 lvl'}});
 expect(p.boards[2].top).toMatchObject({name:'Rival1',level:99});
 expect(Object.hasOwn(p.bots[0],'goal')).toBe(false);
 expect(Object.hasOwn(p.bots[0],'currentGoal')).toBe(false);
 expect(p.results[0].text).toBe('deliver to Haggis');
 expect(p.bots.map((b:any)=>b.name)).toEqual(['Worker','Haggis']);
 expect(publicView({bots:[],farms:[{label:MAIN,names:['Worker']}]}).farms).toEqual([{label:'Haggis',names:['Worker']}]);
});
