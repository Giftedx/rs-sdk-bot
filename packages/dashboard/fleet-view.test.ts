import {test,expect} from 'bun:test';
import {dashboardStatuses,fleetSidesView,healthObservation,localDisplayNames,normalizeLegacySkills,remoteBots,rowOrder,scoreboardView,SIDE_SYNC_MS} from './fleet-view';
import {questProgress} from './goal-details';
import {questDefinitions} from '../core/src/quest-status';

test('scoreboard keeps the remaining list, best live level per skill and the coverage counts',()=>{
 const raw={at:'2026-10-31T11:20:12.643Z',totals:{actions:10,actionsNamed:4},items:{tradeable:20,tradeableHeld:3},
  skills:[{skill:'Attack',bestLive:94,bands:[{band:'70-99',stage:'live-partial'}]},{skill:'Herblore',bands:[]}],
  progress:{skillLevels:95,skills99:0,questsLive:9,questTotal:68,done:false,remaining:['Attack 94/99','quests 9/68 live']}};
 const s:any=scoreboardView(raw);
 expect(s.available).toBe(true);expect(s.at).toBe(Date.parse(raw.at));expect(s.remaining).toEqual(['Attack 94/99','quests 9/68 live']);
 expect(s.skills[0]).toEqual({skill:'Attack',bestLive:94,bands:[{band:'70-99',stage:'live-partial'}]});expect(s.skills[1].bestLive).toBeNull();
 expect(s.quests).toEqual({live:9,total:68});expect(s.items).toEqual({held:3,total:20});expect(s.actions).toEqual({named:4,total:10});
 expect(scoreboardView(null).available).toBe(false);expect(scoreboardView({skills:[]}).available).toBe(false);
});

test('owner goals are the completion source and coverage alone cannot mark done',()=>{
 const raw={at:'2026-11-15T00:00:00Z',skills:[],progress:{done:true,remaining:[]}};
 expect(scoreboardView(raw).done).toBe(false);
 const goals={version:1,done:false,remaining:['Wilderness control unknown'],army:{maxed:2,roster:['A','B','C']}};
 const view=scoreboardView({...raw,goals}) as any;
 expect(view.goals).toEqual(goals);
 expect(view.remaining).toEqual(['Wilderness control unknown']);
});

test('quest totals follow the owner ledger when legacy coverage disagrees',()=>{
 const raw={at:'2026-11-15T00:00:00Z',skills:[],progress:{questsLive:42,questTotal:67},
  goals:{version:1,quests:{complete:45,total:68}}};
 expect((scoreboardView(raw) as any).quests).toEqual({live:45,total:68});
 expect((scoreboardView({...raw,goals:{version:1,quests:{complete:0,total:68}}}) as any).quests).toEqual({live:0,total:68});
});

test('the rows keep their places while the accounts in play write new statuses',()=>{
 const rows=(times:number[])=>[{name:'Main',reserved:true,inWorld:true,at:9},{name:'Practice',practice:true,at:8},{name:'Old',at:1},{name:'Late',at:2},{name:'Feed',seenInFeed:true},
  {name:'Fresh',fresh:true,at:times[0]},{name:'Early',fresh:true,at:times[1]},{name:'Zed',inWorld:true,at:times[2]},{name:'Ann',inWorld:true,at:times[3]}].sort(rowOrder).map(b=>b.name);
 expect(rows([10,20,30,40])).toEqual(['Ann','Zed','Early','Fresh','Feed','Late','Old','Practice','Main']);
 expect(rows([40,30,20,10])).toEqual(rows([10,20,30,40]));
});

test('fleet sides give each side its sync age, accounts, total levels and coins; late orders and sides are marked; done orders drop out',()=>{
 const now=10_000_000;
 const v=fleetSidesView([
  {side:'cloud',at:now-60_000,accounts:[{name:'Zed',at:now-60_000,skills:[{name:'Attack',level:22},{name:'Overall',level:99}],bank:[{id:995,count:100}],inventory:[{name:'Coins',count:5}]}]},
  {side:'local',at:now-4*SIDE_SYNC_MS,accounts:[{name:'Bee',at:1},{name:'Ann',at:2,skills:[]}]},
  {bad:true}],[{id:'o1',from:'A',to:'B',item:'Air talisman',count:1,start:5,end:now-1},{from:'A'},
  {id:'o2',from:'A',to:'B',item:'Coins',count:9,start:4,end:now+1},{id:'o3',from:'A',to:'B',item:'Coins',count:9,start:3,end:now+1},{id:'o4',from:'A',to:'B',item:'Coins',count:9,start:2,end:now+1}],now,
  [{id:'o2',role:'from',ok:true},{id:'o2',role:'to',ok:true},{id:'o3',role:'from',ok:true},{id:'o4',role:'to',ok:false}]);
 expect(v.sides.map(s=>s.side)).toEqual(['local','cloud']);
 expect(v.sides[0]!.late).toBe(true);expect(v.sides[1]!.late).toBe(false);expect(v.sides[0]!.accounts.map((a:any)=>a.name)).toEqual(['Ann','Bee']);
 expect(v.sides[1]!.accounts[0]).toEqual({name:'Zed',at:now-60_000,total:22,coins:105});expect(v.sides[0]!.accounts[1]!.total).toBeNull();
 expect(v.orders[0]).toEqual({id:'o1',from:'A',to:'B',item:'Air talisman',count:1,start:5,end:now-1,state:'open',late:true});
 expect(v.orders.map(o=>o.id+':'+o.state)).toEqual(['o1:open','o3:half','o4:failed']);
});

test('recorded health preserves native vitals or one explicit current Hitpoints skill with its original date',()=>{
 const now=1_000_000,at=now-100,hpAt=now-200,skills=[{name:'Hitpoints',level:30,currentLevel:20}];
 expect(healthObservation({at,hpAt,hp:{now:12,max:30},skills},now)).toEqual({hp:{now:12,max:30},hpAt});
 expect(healthObservation({at,hp:{now:0,max:30}},now)).toEqual({hp:{now:0,max:30},hpAt:at});
 expect(healthObservation({at,skills},now)).toEqual({hp:{now:20,max:30},hpAt:at});
 expect(healthObservation({at,hpAt,skills:[{name:'Attack',level:60,currentLevel:60},{name:'Hitpoints',level:30,currentLevel:0}]},now))
  .toEqual({hp:{now:0,max:30},hpAt});
 expect(healthObservation({at,skills:[{name:'Hitpoints',level:30,currentLevel:42}]},now)).toEqual({hp:{now:42,max:30},hpAt:at});
});

test('health does not infer full vitals from base-only skills or replace explicit unknown or invalid native vitals',()=>{
 const now=1_000_000,at=now-100,skills=[{name:'Hitpoints',level:30,currentLevel:20}],unknown={hp:null,hpAt:null};
 for(const hp of [null,undefined,{},[],{now:-1,max:30},{now:1.5,max:30},{now:'20',max:30},{now:NaN,max:30},
  {now:Number.MAX_SAFE_INTEGER+1,max:30},{now:20,max:0},{now:20,max:-1},{now:20,max:30.5},{now:20,max:'30'},
  {now:20,max:Infinity},{now:20,max:Number.MAX_SAFE_INTEGER+1}]){
  expect(healthObservation({at,hp,skills},now)).toEqual(unknown);
 }
 for(const currentLevel of [undefined,null,-1,1.5,'20',NaN,Infinity,Number.MAX_SAFE_INTEGER+1])
  expect(healthObservation({at,skills:[{name:'Hitpoints',level:30,currentLevel}]},now)).toEqual(unknown);
 for(const level of [undefined,null,0,-1,30.5,'30',NaN,Infinity,Number.MAX_SAFE_INTEGER+1])
  expect(healthObservation({at,skills:[{name:'Hitpoints',level,currentLevel:20}]},now)).toEqual(unknown);
 expect(healthObservation({at,skills:[{name:'Hitpoints',level:30}]},now)).toEqual(unknown);
 expect(healthObservation({at,skills:[...skills,{name:'Hitpoints',level:30,currentLevel:20}]},now)).toEqual(unknown);
 expect(healthObservation({at,skills:[{name:'Attack',level:30,currentLevel:20}]},now)).toEqual(unknown);
});

test('health dates cannot borrow a snapshot publication or feed time, or a heartbeat after an explicit unknown date',()=>{
 const now=1_000_000,at=now-100,hp={now:0,max:30},unknown={hp:null,hpAt:null};
 for(const hpAt of [undefined,null,0,-1,'999999',NaN,Infinity,at+1,now+1])
  expect(healthObservation({at,hpAt,hp,snapshotAt:now,live:{seen:now}},now)).toEqual(unknown);
 for(const accountAt of [undefined,null,0,-1,'999999',NaN,Infinity,now+1])
  expect(healthObservation({at:accountAt,hpAt:now-200,hp,snapshotAt:now,live:{seen:now}},now)).toEqual(unknown);
 expect(healthObservation({at:now-400_000,hp,snapshotAt:now,live:{seen:now}},now))
  .toEqual({hp,hpAt:now-400_000});
});

test('remote and own-side snapshot rows retain recorded health age while a fresh world feed changes only presence',()=>{
 const now=1_000_000,at=now-400_000,hpAt=at-100,server='rs-sdk-demo.fly.dev';
 const account={name:'Worker',server,at,hpAt,skills:[{name:'Hitpoints',level:30,currentLevel:0}]};
 const snapshot={side:'cloud',at:now-1,accounts:[account]};
 const [offline]=remoteBots([snapshot],new Set(),new Map(),new Map(),now);
 expect(offline.hp).toEqual({now:0,max:30});expect(offline.hpAt).toBe(hpAt);expect(offline.inWorld).toBe(false);
 const feed=new Map([['worker',{x:3200,z:3200,level:0,combat:30,seen:now-1}]]);
 const [online]=remoteBots([snapshot],new Set(),feed,new Map(),now);
 expect(online.inWorld).toBe(true);expect(online.fresh).toBe(true);expect(online.lastSeen).toBe(now-1);
 expect(online.hp).toEqual(offline.hp);expect(online.hpAt).toBe(hpAt);expect(online.at).toBe(at);
 const own=dashboardStatuses(new Map(),[snapshot],()=> 'cloud','cloud',now).get('Worker');
 expect(own.snapshotOnly).toBe(true);expect(own.hp).toEqual(offline.hp);expect(own.hpAt).toBe(hpAt);expect(own.at).toBe(at);
 const native={...snapshot,accounts:[{...account,hp:{now:9,max:30}}]};
 expect(remoteBots([native],new Set(),feed,new Map(),now)[0].hp).toEqual({now:9,max:30});
 expect(dashboardStatuses(new Map(),[native],()=> 'cloud','cloud',now).get('Worker').hp).toEqual({now:9,max:30});
 for(const change of [{hpAt:null},{hpAt:now},{at:undefined},{skills:[{name:'Hitpoints',level:30}]},{hp:null}]){
  const raw={...snapshot,accounts:[{...account,...change}]};
  const [row]=remoteBots([raw],new Set(),feed,new Map(),now);
  expect(row.hp).toBeNull();expect(row.hpAt).toBeNull();
 }
});

test('other sides become fleet rows with snapshot levels and items, a world-feed position, and no XP',()=>{
 const now=1_000_000;
 const snaps=[{side:'local',at:1,accounts:[{name:'Mine'}]},{side:'cloud',at:now-5000,accounts:[{name:'TossTheCaber',server:'rs-sdk-demo.fly.dev',at:now-6000,skills:[{name:'Attack',level:22}],inventory:[{id:995,name:'Coins',count:5}],bank:[],equipment:[]},{name:'Dup'},{name:'bad name!'}]}];
 const roster=new Map([['tossthecaber',{x:3200,z:3200,level:0,combat:30,seen:now-1000}]]);
 const rows=remoteBots(snaps,new Set(['dup']),roster,new Map([['tossthecaber',5]]),now);
 expect(rows.map(r=>r.name)).toEqual(['TossTheCaber']);
 const r=rows[0];
 expect(r.side).toBe('cloud');expect(r.remote).toBe(true);expect(r.fresh).toBe(true);expect(r.operation).toBe('observed');
 expect(r.pos).toEqual({x:3200,z:3200,level:0});expect(r.combat).toBe(30);expect(r.skills).toEqual([{name:'Attack',level:22,xp:null}]);
 // The same account in two sides' snapshots is one row: the newer account time wins, in the first row's place.
 const moved=remoteBots([{side:'cloud',at:now-9000,accounts:[{name:'Mover',at:now-9000,skills:[{name:'Attack',level:5}]},{name:'Stay',at:now-9000}]},{side:'cloud-2',at:now-100,accounts:[{name:'mover',at:now-100,skills:[{name:'Attack',level:9}]}]}],new Set(),new Map(),new Map(),now);
 expect(moved.map(r=>[r.name,r.side,r.skills[0]?.level])).toEqual([['mover','cloud-2',9],['Stay','cloud',undefined]]);
 const late=remoteBots(snaps,new Set(),new Map([['tossthecaber',{x:1,z:2,level:0,combat:3,seen:now-60_000}]]),new Map(),now);
 expect(late.find(x=>x.name==='TossTheCaber').fresh).toBe(false);expect(late.find(x=>x.name==='TossTheCaber').pos).toEqual({x:1,z:2,level:0});
 // Last seen is the newer of the snapshot time and the feed sighting, never "never" for an account a snapshot dates.
 expect(remoteBots(snaps,new Set(),new Map(),new Map(),now).find(x=>x.name==='TossTheCaber').lastSeen).toBe(now-6000);
 expect(rows[0].lastSeen).toBe(now-1000);
});
test('a side total counts real skills only, not the Overall row or the unused Stat18 and Stat19 slots',()=>{
 const v=fleetSidesView([{side:'local',at:1,accounts:[{name:'A',skills:[{name:'Overall',level:3},{name:'Attack',level:2},{name:'Stat18',level:1},{name:'Stat19',level:1},{name:'Mining',level:1}]}]}],[],2);
 expect(v.sides[0].accounts[0].total).toBe(3);
});
test('normalizeLegacySkills promotes legacy level-1 Stat18 to Slayer without altering Stat19, synthetic high-level Stat18, or existing Slayer',()=>{
 expect(normalizeLegacySkills([
  {name:'Attack',level:99,xp:1000},
  {name:'Stat18',level:1,currentLevel:1,xp:0},
  {name:'Stat19',level:1,currentLevel:1,xp:0},
  {name:'Runecraft',level:1,xp:0},
 ])).toEqual([
  {name:'Attack',level:99,xp:1000},
  {name:'Slayer',level:1,currentLevel:1,xp:0},
  {name:'Stat19',level:1,currentLevel:1,xp:0},
  {name:'Runecraft',level:1,xp:0},
 ]);
 const synth=[{name:'Mining',level:99,xp:1000},{name:'Stat18',level:99,xp:2000}];
 expect(normalizeLegacySkills(synth)).toBe(synth);
 const withSlayer=[{name:'Slayer',level:50,xp:5000},{name:'Stat18',level:1,xp:0}];
 expect(normalizeLegacySkills(withSlayer)).toBe(withSlayer);
});

test('remote observations retain skill detail, worn slots, journal and bank ages without proving an online session',()=>{
 const now=1_000_000,old=now-400_000,quest=questDefinitions().find(q=>q.name==='Rune Mysteries Quest')!;
 const snapshot={side:'cloud',at:now-1,accounts:[{name:'Worker',server:'rs-sdk-demo.fly.dev',at:now-100,
  skills:[{name:'Magic',level:40,currentLevel:37,xp:37224},{name:'Runecraft',level:1,xp:0}],
  equipment:[{slot:3,id:1387,name:'Staff of fire',count:1}],equipmentObserved:true,
  inventory:null,bank:[{id:995,name:'Coins',count:100}],bankAt:old,
  questJournal:[{...quest,state:'complete'}],questsAt:old,
  pos:{x:2618,z:3333,level:0},combat:58,guildFacts:{varps:{qp:25},questStages:{},unlocks:[]}}]};
 const [r]=remoteBots([snapshot],new Set(),new Map(),new Map(),now);
 expect(r.skills).toEqual([{name:'Magic',level:40,currentLevel:37,xp:37224},{name:'Runecraft',level:1,xp:0}]);
 expect(r.equipment[0].slot).toBe(3);expect(r.equipmentObserved).toBe(true);expect(r.inventory).toBeNull();
 expect(r.bankAt).toBe(old);expect(r.questsAt).toBe(old);expect(r.quests).toEqual(snapshot.accounts[0]!.questJournal);
 expect(r.guildFacts.varps.qp).toBe(25);expect(r.pos).toEqual({x:2618,z:3333,level:0});expect(r.combat).toBe(58);
 expect(r.fresh).toBe(false);expect(r.inWorld).toBe(false);expect(r.operation).toBe('offline');expect(r.live).toBeNull();
 const journal=questProgress([r],now);
 expect(journal.completed).toBe(1);expect(journal.rows.find(row=>row.label==='Worker')?.value).toContain('old');
 const staleFeed=new Map([['worker',{x:1,z:2,level:0,combat:3,seen:old}]]);
 expect(remoteBots([snapshot],new Set(),staleFeed,new Map(),now)[0].pos).toEqual(r.pos);
 const freshFeed=new Map([['worker',{x:3200,z:3200,level:0,combat:60,seen:now-1}]]);
 const observed=remoteBots([snapshot],new Set(),freshFeed,new Map(),now)[0];
 expect(observed.pos).toEqual({x:3200,z:3200,level:0});expect(observed.combat).toBe(60);expect(observed.inWorld).toBe(true);
 expect(observed.bankAt).toBe(old);expect(observed.questsAt).toBe(old);
});

test('missing or invalid remote observation times stay unknown rather than borrowing the account heartbeat',()=>{
 const now=1_000_000,quest=questDefinitions()[0]!;
 for(const value of [undefined,null,0,'999999',now+1,now-1]){
  const [r]=remoteBots([{side:'cloud',at:now,accounts:[{name:'Worker',at:now-2,
   skills:[{name:'Magic',level:1}],bank:[],bankAt:value,quests:['Rune Mysteries Quest'],questJournal:[{...quest,state:'complete'}],questsAt:value}]}],new Set(),new Map(),new Map(),now);
  expect(r.bankAt).toBeNull();expect(r.questsAt).toBeNull();expect(r.skills[0].xp).toBeNull();expect(r.equipmentObserved).toBe(false);
  expect(questProgress([r],now).observed).toBe(0);
 }
 const [legacy]=remoteBots([{side:'cloud',at:now,accounts:[{name:'Worker',at:now-1,quests:['Rune Mysteries Quest']}]}],new Set(),new Map(),new Map(),now);
 expect(legacy.quests).toBeNull();expect(legacy.bank).toBeNull();expect(legacy.bankAt).toBeNull();
});

test('remote owner snapshots replace leftover local display candidates without hiding local or protected accounts',()=>{
 const now=1_000_000,server='rs-sdk-demo.fly.dev',owners=new Map([['mover','cloud'],['mine','local'],['haggis','cloud'],['practice','cloud']]);
 const snapshots=[{side:'cloud',at:now,accounts:[{name:'Mover',server,at:now-10,skills:[{name:'Magic',level:40,xp:37224}]},
  {name:'Mine',server,at:now-10},{name:'Haggis',server,at:now-10},
  {name:'Practice',server,at:now-10}]}];
 const names=localDisplayNames(['mover','Mine','Haggis','Practice','Missing'],snapshots,name=>owners.get(name.toLowerCase()),'local',now);
 expect([...names]).toEqual(['Mine','Haggis','Missing']);
 const rows=remoteBots(snapshots,new Set([...names].map(name=>name.toLowerCase())),new Map(),new Map(),now);
 expect(rows.map(row=>row.name)).toEqual(['Mover','Practice']);expect(rows[0].skills[0].xp).toBe(37224);
 for(const row of [{server:'localhost:8888',at:now-1},{server,at:now+1},{server,at:0},{server,at:now-1,practice:true}]){
  expect([...localDisplayNames(['Mover'],[{side:'cloud',accounts:[{name:'Mover',...row}]}],()=> 'cloud','local',now)]).toEqual(['Mover']);
 }
 expect([...localDisplayNames(['Mover'],snapshots,()=>undefined,'local',now)]).toEqual(['Mover']);
 expect([...localDisplayNames(['Worker','worker','WORKER'],[],()=> 'local','local',now)]).toEqual(['Worker']);
});

test('a fresh container displays its own published observations without borrowing a local session',()=>{
 const now=1_000_000,server='rs-sdk-demo.fly.dev',old=now-400_000;
 const quest={id:7356,name:'Dwarf Cannon',state:'complete'};
 const snapshot={side:'cloud',at:now-1,accounts:[{name:'Worker',server,at:now-10,
  skills:[{name:'Magic',level:40,currentLevel:37,xp:37224}],inventory:[],
  equipment:[{slot:3,id:1387,name:'Staff of fire',count:1}],equipmentObserved:true,
  bank:[{id:995,name:'Coins',count:100}],bankAt:old,questJournal:[quest],questsAt:old,
  pos:{x:2618,z:3333,level:0},combat:58,guildFacts:{varps:{qp:25}},
  result:'ok',tick:9000,started:old,phase:'working',goal:'private session'}]};
 const rows=dashboardStatuses(new Map(),[snapshot],()=> 'cloud','cloud',now);
 const r=rows.get('Worker');
 expect([...rows.keys()]).toEqual(['Worker']);expect(r.snapshotOnly).toBe(true);
 expect(r.at).toBe(now-10);expect(r.snapshotAt).toBe(now-1);expect(r.bankAt).toBe(old);expect(r.questsAt).toBe(old);
 expect(r.skills).toEqual(snapshot.accounts[0]!.skills);expect(r.equipment).toEqual(snapshot.accounts[0]!.equipment);
 expect(r.equipmentObserved).toBe(true);expect(r.quests).toEqual([quest]);expect(r.guildFacts.varps.qp).toBe(25);
 expect(r.goal).toBe('');expect(r.role).toBe('unknown');
 for(const field of ['result','tick','started','phase','xpPerTick','xpPerHour','processActive','inWorld'])expect(r).not.toHaveProperty(field);
 const stale={name:'worker',server,at:old,started:old,result:'fail',skills:[{name:'Magic',level:1}]};
 const newer=dashboardStatuses(new Map([['worker',stale]]),[snapshot],()=> 'cloud','cloud',now);
 expect([...newer.keys()]).toEqual(['Worker']);expect(newer.get('Worker').skills[0].level).toBe(40);
 expect(newer.get('Worker')).not.toHaveProperty('result');
 const tied={...stale,name:'Worker',at:now-10};
 expect(dashboardStatuses(new Map([['Worker',tied]]),[snapshot],()=> 'cloud','cloud',now).get('Worker')).toBe(tied);
});

test('snapshot fallback preserves local practice and protected rows and rejects invalid or former-side observations',()=>{
 const now=1_000_000,server='rs-sdk-demo.fly.dev';
 const practice={name:'Practice',server:'localhost:8888',at:now-100,skills:[]};
 const main={name:'Haggis',server,at:now-100,skills:[]};
 const moved={name:'Mover',server,at:now-100,skills:[]};
 const local=new Map([['Practice',practice],['Haggis',main],['Mover',moved]]);
 const rows=dashboardStatuses(local,[{side:'local',at:now,accounts:[
  {name:'Practice',server,at:now-1},{name:'Haggis',server,at:now-1},{name:'Mover',server,at:now-1},
  {name:'Future',server,at:now+1},{name:'Undated',server},{name:'Wrong',server:'localhost:8888',at:now-1},
  {name:'Test',server,practice:true,at:now-1}]},{side:'cloud',accounts:[{name:'Mover',server,at:now-50}]}],
  n=>n==='Mover'?'cloud':'local','local',now);
 expect([...rows.keys()]).toEqual(['Practice','Haggis','Mover']);
 expect(rows.get('Practice')).toBe(practice);expect(rows.get('Haggis')).toBe(main);expect(rows.get('Mover')).toBe(moved);
 expect(dashboardStatuses(new Map(),[{side:'local',accounts:[{name:'Haggis',server,at:now-1}]}],()=> 'local','local',now).size).toBe(0);
 expect(remoteBots([{side:'cloud',accounts:[{name:'Haggis',server,at:now-1}]}],new Set(),new Map(),new Map(),now)).toEqual([]);
});

test('a published remote assignment is configuration evidence while its account stays offline',()=>{
 const now=10_000_000,server='rs-sdk-demo.fly.dev';
 const snapshots=[{side:'cloud',at:now,accounts:[{name:'Worker',server,at:now-1}]}];
 const plans=[{side:'cloud',at:now-100,jobs:[{accounts:['Other','worker'],script:'scripts/goldfarm.ts',goal:'gold for an army kit',role:'thieving',enabled:true,
  env:{PASSWORD:'private'},note:'private note'}]}];
 const [row]=remoteBots(snapshots,new Set(),new Map(),new Map(),now,'local',plans,()=> 'cloud');
 expect(row.planJob).toEqual({account:'Worker',side:'cloud',at:now-100,state:'configured',script:'scripts/goldfarm.ts',goal:'gold for an army kit',role:'thieving',enabled:true});
 expect(row.currentGoal).toBe('Planned: gold for an army kit');expect(row.goal).toBeNull();expect(row.role).toBeNull();
 expect(row.operation).toBe('offline');expect(row.inWorld).toBe(false);expect(row.fresh).toBe(false);
 for(const field of ['processActive','xpPerTick','xpPerHour'])expect(row).not.toHaveProperty(field);
 expect(JSON.stringify(row)).not.toContain('private');
 const disabled=remoteBots(snapshots,new Set(),new Map(),new Map(),now,'local',[{...plans[0],jobs:[{...plans[0]!.jobs[0],enabled:false}]}],()=> 'cloud')[0];
 expect(disabled.currentGoal).toBe('Disabled: gold for an army kit');expect(disabled.operation).toBe('offline');
});

test('remote assignment display rejects missing, stale, future, wrong-side and former-owner plans',()=>{
 const now=10_000_000,snapshots=[{side:'cloud',accounts:[{name:'Worker',server:'rs-sdk-demo.fly.dev',at:now-1}]}];
 const plan={side:'cloud',at:now-1,jobs:[{account:'Worker',script:'scripts/goldfarm.ts',goal:'kit coins'}]};
 for(const plans of [[],[{...plan,at:now-3*SIDE_SYNC_MS-1}],[{...plan,at:now+1}],[{...plan,side:'cloud-2'}],[{...plan,jobs:[{...plan.jobs[0],account:'Other'}]}]]){
  const [row]=remoteBots(snapshots,new Set(),new Map(),new Map(),now,'local',plans,()=> 'cloud');
  expect(row.planJob).toBeNull();expect(row.currentGoal).toBe('');expect(row.operation).toBe('offline');
 }
 expect(remoteBots(snapshots,new Set(),new Map(),new Map(),now,'local',[plan],()=> 'cloud-2')[0].planJob).toBeNull();
});


test('cross-side orders keep an uncertain transfer visible for reconciliation',()=>{
 const now=10000,order={id:'trade',from:'A',to:'B',server:'rs-sdk-demo.fly.dev',item:'Coins',count:9,start:1,end:9000};
 const state=(receipts:unknown[])=>fleetSidesView([],[order],now,receipts).orders[0]?.state;
 const from={version:2,id:'trade',role:'from',account:'A',partner:'B',server:order.server,item:'Coins',requested:9,
  state:'settled',ok:true,count:9,at:8000,claim:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',logout:{attemptId:'1000000000000-1-1',at:7000,sha256:'a'.repeat(64)},
  inventory:{before:9,after:0}};
 const to={...from,role:'to',account:'B',partner:'A',claim:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',inventory:{before:0,after:9},bank:{count:9,at:6000}};
 expect(state([from,to])).toBeUndefined();
 expect(state([from,{...to,state:'reconcile',ok:false}])).toBe('reconcile');
 expect(state([from,{...to,bank:undefined}])).toBe('reconcile');
 expect(state([{...from,version:3},{...to,version:3}])).toBe('reconcile');
 const failed={state:'failed',ok:false,count:0,inventory:undefined,bank:undefined};
 expect(state([{...from,...failed},{...to,...failed}])).toBe('failed');
});
