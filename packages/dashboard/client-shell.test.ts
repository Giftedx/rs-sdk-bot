import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {questPointObservation} from './goals';
import {healthObservation,remoteBots} from './fleet-view';
const shell=readFileSync(new URL('./client-shell.js',import.meta.url),'utf8');
const pricingSource=shell.slice(shell.indexOf('  const priceName='),shell.indexOf('  // Item stats (RuneLite'));
const pricing=(S:any)=>new Function('S','window',`${pricingSource};return {price,priceKey};`)(S,{});
const healthSource=shell.slice(shell.indexOf('  function recordedHp('),shell.indexOf('  const curLevel='));
const questPointSource=shell.slice(shell.indexOf('  function questPointsOf('),shell.indexOf('  function questReqs('));
const questStateSource=shell.split('\n').find(line=>line.startsWith('  const questState='))??'';
const reportedTotalSource=shell.split('\n').find(line=>line.startsWith('  const reportedTotal='))??'';
const equipmentValue=new Function(`${shell.slice(shell.indexOf('  function equipmentValue('),shell.indexOf('  function wornBonuses('))};return equipmentValue;`)();

function fleetOverlay(goals:any,owner=true,clock:any={now:Date.now()}){
 const source=shell.slice(shell.indexOf('  function overlay(){'),shell.indexOf('  // Skills tab tooltip'));
 const el={innerHTML:'',offsetHeight:0};
 new Function('S','window','hud','account','E','nf','gp',`${source};overlay();`)
  ({...clock,bots:[],boards:[{best:{rank:1}}],scoreboard:{goals}}, {atlasOperator:()=>owner},
   {querySelector:(s:string)=>s==='.game-overlay'?el:null},()=>null,String,String,String);
 return el.innerHTML;
}

test('the owner overlay shows current goal evidence without a target for every board',()=>{
 const now=Date.now(),goals={version:1,main:{rank:2,rankAt:now-1000},specialists:{rank1s:[{board:'Mining',at:now-1000},{board:'Mining',at:now-2000},{board:'Fishing',at:now-3_600_001}]},quests:{complete:45,total:68},army:{maxed:2,roster:['A','B','C','D','E','F']}};
 const html=fleetOverlay(goals);
 expect(html).toContain('Project goals');expect(html).toContain('Main Overall');expect(html).toContain('#2');
 expect(html).toContain('1 observed');expect(html).toContain('45 / 68');expect(html).toContain('2 / 6');
 expect(html).not.toContain('Race to #1');expect(html).not.toContain(' / 1');
 expect(fleetOverlay({...goals,main:{rank:1,rankAt:now-3_600_001}})).toContain('Rank stale');
 // A fact that nobody measured takes no line.
 expect(fleetOverlay({...goals,main:{rank:null,rankAt:null}})).not.toContain('Main Overall');
});

test('both overlays count the Iron Man boards that we lead beside the main boards',()=>{
 const now=Date.now(),ironmanRivals=[{board:'Overall',ours:{rank:1}},{board:'Attack',ours:{rank:3}},{board:'Fishing',ours:null},{board:'Quest Points',ours:{rank:1}}];
 const goals={version:1,main:{rank:2,rankAt:now-1000},quests:{complete:45,total:68}};
 for(const owner of [true,false]){
  const text=fleetOverlay(goals,owner,{now,ironmanRivals}).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
  expect(text).toContain('Iron Man #1s 2 / 4');expect(text.includes('Main boards at #1 1')).toBe(!owner);
 }
});

test('the public overlay uses observed fleet hiscores and omits private owner goals',()=>{
 const html=fleetOverlay({version:1,main:{rank:2},quests:{complete:45,total:68}},false);
 expect(html).toContain('Fleet hiscores');expect(html).toContain('Main boards at #1');expect(html).not.toContain('Iron Man #1s');
 expect(html).not.toContain('Project goals');expect(html).not.toContain('45 / 68');
 expect(html).not.toContain('Race to #1');expect(html).not.toContain(' / 1');
});

test('goal evidence uses the server clock and continues aging on a stale hosted snapshot',()=>{
 const observed=Date.now()+7_200_000,goals={version:1,main:{rank:1,rankAt:observed-1000},specialists:{rank1s:[{board:'Mining',at:observed-1000}]}};
 expect(fleetOverlay(goals,true,{now:observed})).toContain('1 observed');
 const old=fleetOverlay(goals,true,{now:observed,hosted:{at:observed},hostedAge:3_600_001});
 expect(old).toContain('Rank stale');expect(old).not.toContain('Specialist #1s');
});

test('the fleet search shortcut focuses the visible search control',()=>{
 const code=shell.slice(shell.lastIndexOf("  window.addEventListener('keydown'"),shell.indexOf('  window.atlasClient='));
 let handler:any,focused='',opened='';
 new Function('window','document','$','showPlugin',code)({addEventListener:(_t:string,f:any)=>handler=f},{body:{}},(s:string)=>({focus:()=>focused=s}),(id:string)=>opened=id);
 handler({key:'/',target:{tagName:'BODY'},preventDefault:()=>{},stopPropagation:()=>{}});
 expect(opened).toBe('fleet');expect(focused).toBe('#op-fleet-search');
});

test('Free camera clears the selected account and asks the 3D viewer to stop following',()=>{
 const code=shell.slice(shell.indexOf('  const focusFree='),shell.indexOf('  function focusStep('));
 const messages:any[]=[],window:any={atlasFollowOther:'Worker'};let renders=0;
 const selected=new Function('$','window','location','render',`let sel='Worker',picked=false,rswFor='Worker',linkRead=true;${code};return()=>{focusFree();return sel;};`)(()=>({contentWindow:{postMessage:(m:any)=>messages.push(m)}}),window,{origin:'http://localhost'},()=>renders++);
 expect(selected()).toBeNull();expect(window.atlasFollowOther).toBeNull();expect(window.atlasFreeCamera).toBe(true);
 expect(messages).toEqual([{atlasFreeCamera:true}]);expect(renders).toBe(1);
});

function focusStepper(bots:any[],sel:string|null,window:any={}){
 const live=shell.slice(shell.indexOf('  const focusLive='),shell.indexOf('  function focusState('));
 const step=shell.slice(shell.indexOf('  function focusStep('),shell.indexOf('  function focusChoose('));
 const picks:string[]=[];
 return {picks,step:new Function('S','sel','window','pick',`${live}${step};return focusStep;`)({bots},sel,window,(n:string)=>picks.push(n))};
}

test('the step buttons walk only accounts in the world, in name order, and wrap round',()=>{
 const bots=[{name:'Zed',inWorld:true},{name:'Away',inWorld:false},{name:'Ann',inWorld:true},{name:'Lab',inWorld:true,practice:true}];
 const a=focusStepper(bots,'Zed');a.step(1);a.step(-1);expect(a.picks).toEqual(['Ann','Ann']);
 const b=focusStepper(bots,'Away',{atlasFreeCamera:true});b.step(1);b.step(-1);expect(b.picks).toEqual(['Ann','Zed']);
 const c=focusStepper([],null);c.step(1);expect(c.picks).toEqual([]);
});

function focusMoves(from:string|null,to:string|null,state='ready'){
 const code=shell.slice(shell.indexOf('  function focusMoved('),shell.indexOf('  const focusFree='));
 const said:string[]=[],classes=new Set<string>(),box={classList:{add:(c:string)=>classes.add(c),remove:(c:string)=>classes.delete(c)},offsetWidth:0};
 new Function('mode','VIEWER','focusTarget','safeName','focus','focusNote','focusSay','$','from','name',`let flightTo=null;${code};focusMoved(from,name);`)('3d',{state},()=>to,String,box,box,(s:string)=>said.push(s),()=>box,from,to??'Away');
 return {said,classes};
}

test('a switch shows a flight, also from free camera, or that the account is not in the world',()=>{
 expect(focusMoves('Ann','Zed').said).toEqual(['Flying to Zed']);expect(focusMoves('Ann','Zed').classes.has('flying')).toBe(true);
 expect(focusMoves(null,'Zed').said).toEqual(['Flying to Zed']);
 expect(focusMoves('Ann',null).said).toEqual(['Away is not in the world. The camera stays here.']);
 expect(focusMoves('Ann','Ann').said).toEqual([]);expect(focusMoves('Ann','Zed','loading').said).toEqual([]);
});

test('the switcher is the only follow control left on the page',()=>{
 const page=['client-shell.js','map-shell.js','operations.js','index.html'].map(f=>readFileSync(new URL('./'+f,import.meta.url),'utf8')).join('\n');
 for(const gone of ['atlas-locate',"'locate'",'data-act="follow"','data-world-go','id="bt"','TOUR_AT','client-account','dblclick'])expect(page).not.toContain(gone);
});

test('the tour steps through the switcher only while the 3D view is ready and shown',()=>{
 const code=shell.slice(shell.indexOf('  function tourStep(){'),shell.indexOf('  function tourSet('));
 const run=(mode:string,state:string,hidden:boolean)=>{const steps:number[]=[];new Function('mode','VIEWER','document','focusStep','let touring=false;'+code+';tourStep();')(mode,{state},{hidden},(n:number)=>steps.push(n));return steps;};
 expect(run('3d','ready',false)).toEqual([1]);
 expect(run('2d','ready',false)).toEqual([]);expect(run('3d','loading',false)).toEqual([]);expect(run('3d','ready',true)).toEqual([]);
});

test('a choice made in the 3D view ends the tour',()=>{
 expect(shell).toContain('window.atlasClient={follow:name=>{if(name)linkRead=true;wallEnd(false);tourSet(false);previousPick(name);},');
 const code=shell.slice(shell.indexOf('  function tourStep(){'),shell.indexOf('  function tourSet('));
 const ended:boolean[]=[],steps:number[]=[];(globalThis as any).atlasFollowOther='Someone';
 try{new Function('mode','VIEWER','document','focusStep','tourSet','let touring=false;'+code+';tourStep();')('3d',{state:'ready'},{hidden:false},(n:number)=>steps.push(n),(on:boolean)=>ended.push(on));}finally{delete (globalThis as any).atlasFollowOther;}
 expect(ended).toEqual([false]);expect(steps).toEqual([]);
});

test('dialog keyboard events leave the bank and game tabs behind them unchanged',()=>{
 const start=shell.lastIndexOf("  window.addEventListener('keydown',e=>{");
 const code=shell.slice(start,shell.indexOf('  window.atlasClient=',start));
 const run=(modal:boolean,key:string)=>{
  const removed:string[]=[];let listener:any,tabChanges=0,prevented=false;
  const window={atlasWallOn:()=>false,addEventListener:(_type:string,fn:any)=>listener=fn};
  new Function('window','document','focus','focusOpen','wallEnd','context','hud','gamePanel',`let selectedTab='inventory';${code}`)(window,{body:{}},{classList:{contains:()=>false}},()=>{},()=>false,null,{querySelector:(s:string)=>({remove:()=>removed.push(s)}),classList:{remove:()=>{}}},()=>tabChanges++);
  listener({key,target:{tagName:'BUTTON',closest:()=>modal?{}:null},preventDefault:()=>{prevented=true;},stopPropagation:()=>{}});
  return {removed,tabChanges,prevented};
 };
 expect(run(true,'Escape').removed).toEqual([]);expect(run(true,'F2').tabChanges).toBe(0);
 expect(run(false,'Escape').removed).toContain('.game-bank');expect(run(false,'F2')).toMatchObject({tabChanges:1,prevented:true});
 // F5 reloads the page.
 expect(run(false,'F5')).toMatchObject({tabChanges:0,prevented:false});
});

test('an open bank redraws newer observations and closes when its account changes',()=>{
 const code=shell.slice(shell.indexOf('  function openBank(){'),shell.indexOf('  // Orbs as RuneLite'));
 let current:any={name:'Worker',bankAt:1,bank:[{name:'Coins',count:10}]},removed=false;
 const nodes:any={};const node=(s:string)=>nodes[s]??=(s==='input'?{value:''}:{insertAdjacentHTML:()=>{},innerHTML:'',textContent:''});
 const modal:any={dataset:{},setAttribute:()=>{},querySelector:node,remove:()=>removed=true};
 new Function('account','document','hud','window','E','safeName','age','stackValue','gp','icon','qty','priceTip','statTip',`${code};openBank();`)(()=>current,{createElement:()=>modal},{querySelector:()=>null,append:()=>{}},{atlasOperator:()=>true},String,String,String,()=>({value:10,unpriced:0}),String,()=>'',String,()=> '',()=>'');
 expect(node('.bank-items').innerHTML).toContain('× 10');
 current={...current,bankAt:2,bank:[{name:'Coins',count:25}]};node('input').oninput();
 expect(node('.bank-items').innerHTML).toContain('× 25');
 current={name:'Other',bank:[]};node('input').oninput();expect(removed).toBe(true);
});

test('bank search counts matched slots and distinguishes missing, empty and unmatched inventory',()=>{
 const code=shell.slice(shell.indexOf('  function openBank(){'),shell.indexOf('  // Orbs as RuneLite'));
 let current:any={name:'Worker',bankAt:1,bank:[{name:'Coins',count:10},{name:'Shark',count:25}]};
 const nodes:any={},node=(s:string)=>nodes[s]??=(s==='input'?{value:''}:{innerHTML:'',textContent:''});
 const modal:any={dataset:{},setAttribute:()=>{},querySelector:node,remove:()=>{}};
 new Function('account','document','hud','window','E','safeName','age','stackValue','gp','icon','qty','priceTip','statTip',`${code};openBank();`)
  (()=>current,{createElement:()=>modal},{querySelector:()=>null,append:()=>{}},{atlasOperator:()=>true},String,String,String,()=>({value:10,unpriced:0}),String,()=>'',String,()=>'',()=>'');
 expect(node('.bank-count').textContent).toBe(2);
 node('input').value='  sHaRk  ';node('input').oninput();
 expect(node('.bank-count').textContent).toBe('1 / 2');expect(node('.bank-items').innerHTML).toContain('Shark');expect(node('.bank-items').innerHTML).not.toContain('Coins');
 node('input').value='Lobster';node('input').oninput();
 expect(node('.bank-count').textContent).toBe('0 / 2');expect(node('.bank-items').innerHTML).toContain('No items match your search.');
 expect(node('.bank-items').innerHTML).toContain('class="game-muted bank-empty" role="status"');
 current={...current,bank:[]};node('input').oninput();
 expect(node('.bank-items').innerHTML).toContain('This bank is empty.');expect(node('.bank-items').innerHTML).not.toContain('No items match');
 current={name:'Worker'};node('input').oninput();
 expect(node('.bank-count').textContent).toBe('—');expect(node('.bank-items').innerHTML).toContain('No bank inventory has been reported');expect(node('.bank-items').innerHTML).not.toContain('This bank is empty.');
 current={name:'Worker',bank:[{name:'Lobster',count:4}],bankAt:2};modal.refreshObservation();
 expect(node('.bank-count').textContent).toBe('1 / 1');expect(node('.bank-items').innerHTML).toContain('Lobster');
 node('input').value='   ';node('input').oninput();expect(node('.bank-count').textContent).toBe(1);
});

function questPanel(bot:any,filter='all',now=Date.now(),query=''){
 const code=shell.slice(shell.indexOf("    if(selectedTab==='quests'&&questScope==='fleet')"),shell.indexOf("    if(selectedTab==='friends')"));
 return new Function('b','questFilter','questQuery','E','age','S',`${questPointSource};const selectedTab='quests',questDetail='',questScope='account',fleetQuests=()=>'',questScopeBar=()=>'';let html='';${code};return html;`)(bot,filter,query,String,String,{now});
}

test('the account Quest Journal explains empty searches and filters without calling missing data empty',()=>{
 const bot={quests:[{name:'Imp Catcher',state:'not started'}]};
 expect(questPanel(bot,'all',Date.now(),'  iMp  ')).toContain('data-quest="Imp Catcher"');
 const unmatched=questPanel(bot,'all',Date.now(),'Dragon');
 expect(unmatched).toContain('No quests match your search or filter.');expect(unmatched).not.toContain('data-quest="Imp Catcher"');
 expect(questPanel(bot,'completed')).toContain('No quests match your search or filter.');
 expect(questPanel({})).toContain('Quest progress has not been reported');expect(questPanel({})).not.toContain('No quests match');
});

test('the account picker retains a missing chosen account instead of displaying Free camera',()=>{
 const code=shell.slice(shell.indexOf('  function accountChoices(){'),shell.indexOf('  function refresh(){'));
 const choices=new Function('S','sel','window',code+';return accountChoices();')({bots:[{name:'Other',inWorld:true}]},'Chosen',{});
 expect(choices).toContainEqual({name:'Chosen',inWorld:false,missing:true});
 expect(choices.filter((b:any)=>b.name==='Chosen')).toHaveLength(1);
 const followed=new Function('S','sel','window',code+';return accountChoices();')({bots:[]},null,{atlasFollowOther:'Stranger'});
 expect(followed).toContainEqual({name:'Stranger',inWorld:true,following:true});
});

test('quest points need a point observation, not the number of completed quests',()=>{
 const bot={quests:[{name:'One quest',state:'complete'}]};
 expect(questPanel(bot)).toContain('Quest Points: —');
 expect(questPanel({...bot,ranks:[{board:'Quest Points',level:4}]})).toContain('Quest Points: 4');
});

test('quest requirements, journal and chat use the backend selected QP, including explicit unknown',()=>{
 const now=1_000_000,server='rs-sdk-demo.fly.dev';
 const code=questStateSource+shell.slice(shell.indexOf("  // Quest requirements (RuneLite's Quest Helper)"),shell.indexOf('  // The third list is XP that is one of several outcomes'));
 const data={Gate:{s:[],q:[],qp:[55,1]}},sync=(v:any):any=>({then:(f:any)=>sync(f(v))});
 const t=new Function('S','asset','fetch','E',`${code};return {questPointsOf,questReqs,questReady};`)({now},String,()=>sync({ok:true,json:()=>data}),String);
 let current:any={name:'Worker',server,at:now-10,guildFacts:{varps:{qp:55}},ranksAt:now-1000,ranks:[{board:'Quest Points',level:50,rank:12}],quests:[]};
 current.questPoints=questPointObservation(current,now);
 const chat=shell.slice(shell.indexOf('  function chatLookup(text){'),shell.indexOf('  // Opponent information',shell.indexOf('  function chatLookup(text){')));
 const lookup=new Function('S','account','safeName','nf',`${questPointSource};${chat};return chatLookup;`)({now},()=>current,String,String);
 expect(t.questReqs(current,'Gate')).toEqual([{text:'55 quest points',ok:true,have:55,src:1}]);
 expect(t.questReady(current,{name:'Gate',state:'not started'})).toBe(true);
 expect(questPanel(current,'all',now)).toContain('Quest Points: 55');
 expect(lookup('!qp')).toBe('Worker: 55 quest points.');
 expect(current.quests).toEqual([]);
 current={...current,questPoints:null};
 expect(t.questReqs(current,'Gate')[0]).toMatchObject({have:null,ok:null});
 expect(t.questReady(current,{name:'Gate',state:'not started'})).toBe(false);
 expect(questPanel(current,'all',now)).toContain('Quest Points: —');
 expect(lookup('!qp')).toBe('Worker: quest points not reported.');
 current={...current,questPoints:{points:0,at:now-10,source:'status'}};
 expect(t.questReqs(current,'Gate')[0]).toMatchObject({have:0,ok:false});
 expect(questPanel(current,'all',now)).toContain('Quest Points: 0');expect(lookup('!qp')).toBe('Worker: 0 quest points.');
 current={...current,ranksAt:now-1,ranks:[{board:'Quest Points',level:60,rank:4}],questPoints:{points:60,at:now-1,source:'hiscores'}};
 expect(lookup('!qp')).toBe('Worker: 60 quest points · rank #4.');
});

test('current QP cannot fall back after invalid values while old APIs retain compatible safe rank display',()=>{
 const now=1_000_000,t=new Function('S',`${questPointSource};return questPointsOf;`)({now});
 const base={name:'Worker',server:'rs-sdk-demo.fly.dev',ranks:[{board:'Quest Points',level:55,rank:12}]};
 expect(t(base)).toEqual({points:55,at:null,source:'hiscores',rank:12});
 for(const questPoints of [null,undefined,{points:-1,at:now-1,source:'status'},{points:1.5,at:now-1,source:'status'},
  {points:Number.MAX_SAFE_INTEGER+1,at:now-1,source:'status'},{points:55,at:now+1,source:'status'},{points:55,at:null,source:'status'},
  {points:55,at:now-1,source:'unknown'}])expect(t({...base,questPoints})).toBeNull();
 for(const change of [{practice:true},{server:'foreign'},{server:null},{account:'Other'}])expect(t({...base,...change})).toBeNull();
 for(const at of [null,undefined,0,now+1]){
  expect(t({...base,ranksAt:at})).toBeNull();
  expect(t({...base,ranksAt:now-1,ranks:[{...base.ranks[0],at}]})).toBeNull();
 }
 for(const change of [{account:'Other'},{server:'foreign'},{practice:true},{level:'55'},{level:-1}])
  expect(t({...base,ranks:[{...base.ranks[0],...change}]})).toBeNull();
 expect(t({...base,ranks:[...base.ranks,{board:'Quest Points',level:60}]})).toBeNull();
});

test('unknown quest flags stay separate from observed started quests',()=>{
 const bot={quests:[{name:'Unobserved quest',state:'unknown'},{name:'Observed quest',state:'started'}]};
 const panel=questPanel(bot,'in progress');
 expect(panel).toContain('Started 1');expect(panel).toContain('Unknown 1');expect(panel).not.toContain('data-quest="Unobserved quest"');
 expect(questPanel(bot,'unknown')).toContain('data-quest="Unobserved quest"');
});

test('a visitor reads job names as words and does not see housekeeping runs',()=>{
 const start=shell.indexOf('  window.atlasHousekeeping='),code=shell.slice(start,shell.indexOf('\n',shell.indexOf('  window.atlasJobName=')));
 const w:any={};new Function('window',code)(w);
 expect(w.atlasJobName('death-plateau-bread')).toBe('death plateau bread');
 expect(w.atlasJobName('feathers at the chicken pen 3017,3295')).toBe('feathers at the chicken pen');
 expect(w.atlasJobName('Grand Exchange trade')).toBe('Grand Exchange trade');
 for(const job of ['read-bank','recover-oreelse-mithril-qualified-entry','chain-herblore-order-mightyrod'])expect(w.atlasHousekeeping(job)).toBe(true);
 expect(w.atlasHousekeeping('fire and earth runes from Betty')).toBe(false);
});

test('friends use world presence rather than the age of the last status file',()=>{
 const code=shell.slice(shell.indexOf("    if(selectedTab==='friends')"),shell.indexOf("    if(selectedTab==='settings')"));
 const friends=(owner:boolean)=>new Function('S','E','safeName','window',`const selectedTab='friends';let html='';${code};return html;`)({bots:[{name:'Offline',fresh:true,inWorld:false},{name:'Online',fresh:false,inWorld:true}]},String,String,{atlasOperator:()=>owner});
 const html=friends(true);
 expect(html).toContain('<span>Offline</span><span class="friend-off">Offline</span>');
 expect(html).toContain('<span>Online</span><span class="friend-on">local</span>');
 expect(friends(false)).toContain('<span>Online</span><span class="friend-on">Online</span>');
 expect(html.indexOf('data-friend="Online"')).toBeLessThan(html.indexOf('data-friend="Offline"'));
});

test('the Playing overlay excludes a freshly logged-out account',()=>{
 const code=shell.slice(shell.indexOf('  function overlay(){'),shell.indexOf('    // The last job of a held run can have failed.'));
 const element={innerHTML:''};
 new Function('S','account','hud','E','window',`${code}};overlay();`)({bots:[{name:'Stopped',fresh:true,operation:'offline'}]},()=>null,{querySelector:()=>element},String,{atlasOperator:()=>true});
 expect(element.innerHTML).toContain('<span>Playing</span><b>0 / 1</b>');
});

test('infoboxes: boosted and drained skills of the followed account; Hitpoints and Prayer stay in the orbs',()=>{
 const code=shell.slice(shell.indexOf('  function infoboxes(){'),shell.indexOf('  // Board progress'));
 const el={innerHTML:''};
 const run=new Function('account','hud','E','asset','skillFile','dur','age','realSkill',code+';infoboxes();');
 const skills=[{name:'Attack',level:60,currentLevel:65},{name:'Strength',level:50,currentLevel:45},{name:'Defence',level:40,currentLevel:40},{name:'Hitpoints',level:56,currentLevel:30},{name:'Prayer',level:43,currentLevel:0}];
 run(()=>({name:'Worker',skills}),{querySelector:()=>el},String,(n:string)=>n,(n:string)=>n.toLowerCase(),String,String,(k:any)=>k.name!=='Overall');
 expect(el.innerHTML).toContain('class="infobox boost-up" title="Attack boosted: 65 / 60"');
 expect(el.innerHTML).toContain('class="infobox boost-down" title="Strength drained: 45 / 50"');
 expect(el.innerHTML).not.toContain('Defence');expect(el.innerHTML).not.toContain('Hitpoints');expect(el.innerHTML).not.toContain('Prayer');
});

function lookupHarness(fetch:(url:any)=>Promise<unknown>){
 const code=shell.slice(shell.indexOf('  function refreshWorldLookup(){'),shell.indexOf('  window.atlasLookup=lookup;'));
 const target={innerHTML:''};
 return new Function('fetch','body','lookupCard','put',`let worldLookup=null,worldLookupRequest=0,selectedPlugin='boards',hiscoreName='',hiscoreSel=null,sel=null,hiscoresMode='fleet';const S=null,showPlugin=()=>{},refreshHiscoreAccount=()=>{};${code};return{lookup,value:()=>worldLookup};`)(fetch,{querySelector:()=>target},JSON.stringify,(el:{innerHTML:string},html:string)=>el.innerHTML=html);
}

test('player lookup shows HTTP errors instead of an unnamed empty player',async()=>{
 const h=lookupHarness(async()=>Response.json({error:'Player service unavailable'},{status:503}));
 h.lookup('Worker');await Bun.sleep(0);
 expect(h.value().name).toBe('Worker');expect(h.value().note).toContain('Player service unavailable');
});

test('an old lookup failure cannot overwrite the player chosen afterward',async()=>{
 let rejectOld!:(error:Error)=>void;
 const h=lookupHarness((url:any)=>String(url).includes('Old')?new Promise((_resolve,reject)=>{rejectOld=reject;}):Promise.resolve(Response.json({name:'New',rows:[]})));
 h.lookup('Old');h.lookup('New');await Bun.sleep(0);rejectOld(Error('Old lookup failed'));await Bun.sleep(0);
 expect(h.value().name).toBe('New');expect(h.value().rows).toEqual([]);
});

test('infoboxes: a reached goal has no goal box', () => {
 const code=shell.slice(shell.indexOf('  function infoboxes(){'),shell.indexOf('  // Board progress'));
 const el={innerHTML:''};
 const run=new Function('account','hud','E','asset','skillFile','dur','age','realSkill',code+';infoboxes();');
 const stubs=[{querySelector:()=>el},String,(n:string)=>n,(n:string)=>n.toLowerCase(),String,String,(k:any)=>k.name!=='Overall'] as const;
 run(()=>({name:'Worker',goalSkill:'Thieving',goalLevel:99,goalNow:99,eta:'0m 0s',skills:[]}),...stubs);expect(el.innerHTML).not.toContain('Thieving');
 run(()=>({name:'Worker',goalSkill:'Thieving',goalLevel:99,goalNow:60,eta:'2h',skills:[]}),...stubs);expect(el.innerHTML).toContain('Thieving 60 → 99 in 2h');
});

test('Connection lost stays off the 3D view while the hosted stale bar reports old data',()=>{
 const line=shell.split('\n').find(l=>l.startsWith('  function screens()'))!;
 const lostFor=(stale:boolean,age:number)=>{
  const lost={hidden:true},hud={querySelector:(s:string)=>s==='#game-lost'?lost:null};
  const document={documentElement:{classList:{contains:(c:string)=>stale&&c==='fleet-stale'}}};
  new Function('hud','document','S','connected','lastReceived',`${line};screens();`)(hud,document,{},true,Date.now()-age);
  return !lost.hidden;
 };
 expect(lostFor(false,60_000)).toBe(true);
 expect(lostFor(false,1000)).toBe(false);
 expect(lostFor(true,60_000)).toBe(false);
});

// A stand-in for the few DOM calls the wall makes: elements keep what the code sets on them.
function fakeDom(){
 const all:any[]=[];
 const createElement=(tag:string)=>{
  const el:any={tagName:tag.toUpperCase(),className:'',children:[] as any[],parent:null,next:null,dataset:{},attrs:{} as Record<string,string>,listeners:{} as Record<string,Function>,hidden:false,textContent:'',innerHTML:'',title:'',rect:{left:0,top:0,width:0,height:0},offsetWidth:0,
   style:{setProperty(k:string,v:string){this[k]=v;}} as any,
   classList:{contains:(c:string)=>el.className.split(' ').includes(c),add:(...c:string[])=>{for(const x of c)if(!el.classList.contains(x))el.className=(el.className+' '+x).trim();},remove:(...c:string[])=>{el.className=el.className.split(' ').filter((x:string)=>!c.includes(x)).join(' ');},toggle:(c:string,on:boolean)=>on?el.classList.add(c):el.classList.remove(c)},
   append:(...c:any[])=>{for(const x of c){x.parent=el;el.children.push(x);}},remove:()=>{if(el.parent)el.parent.children=el.parent.children.filter((x:any)=>x!==el);el.parent=null;},after:(x:any)=>{el.next=x;},
   setAttribute:(k:string,v:string)=>{el.attrs[k]=v;},getAttribute:(k:string)=>el.attrs[k]??null,addEventListener:(t:string,f:Function)=>{el.listeners[t]=f;},blur:()=>{},getBoundingClientRect:()=>el.rect};
  all.push(el);return el;
 };
 return {createElement,all,byClass:(c:string)=>all.filter(e=>e.className.split(' ').includes(c))};
}
const fakeStore=(start:Record<string,string>={})=>{const data={...start};return {data,getItem:(k:string)=>data[k]??null,setItem:(k:string,v:string)=>{data[k]=String(v);}};};
// The Fleet wall code with the page state it reads. Every message to the viewer and every pick() lands in one log.
function fleetWall(bots:any[],start:{sel?:string|null,free?:boolean,other?:string|null,mode?:string,state?:string,touring?:boolean,store?:any,still?:boolean}={}){
 const live=shell.slice(shell.indexOf('  const focusLive='),shell.indexOf('  function focusState('));
 const state=shell.slice(shell.indexOf('  function focusState('),shell.indexOf('  function focusRows('));
 const code=shell.slice(shell.indexOf('  // Fleet wall:'),shell.indexOf("  focusFind.addEventListener('input',focusRows);"));
 const phone={matches:false},log:any[]=[],said:string[]=[],classes={add:()=>{},remove:()=>{}},dom=fakeDom(),frames:Function[]=[],links:number[]=[];
 const window:any={atlasFreeCamera:!!start.free,atlasFollowOther:start.other??null,atlasFollow3d:()=>true,matchMedia:(q:string)=>({matches:!!start.still&&q.includes('reduce')})};
 const S={bots},VIEWER={state:start.state??'ready',origin:'http://localhost'},store=start.store??fakeStore();
 const st=(b:any)=>b.inWorld&&b.fresh&&b.action!=='idle'?['on','playing']:['wd','in world'];
 const frame={contentWindow:{postMessage:(m:any)=>log.push(m)},rect:{left:0,top:48,width:1048,height:757},getBoundingClientRect(){return this.rect;}};
 const hud=dom.createElement('div'),wallButton=dom.createElement('button');
 const api=new Function('S','VIEWER','window','st','$','focusSay','focusOpen','focus','focusNote','log','safeName','phoneWidth','document','hud','wallButton','localStorage','writeLink','requestAnimationFrame',`
  let keysOpened=0;window.atlasWallKeys=()=>{keysOpened++;};
  let mode=${JSON.stringify(start.mode??'3d')},sel=${JSON.stringify(start.sel??null)},wall=null,wallLinked=false,linkRead=true,tourTimer=${start.touring?'setInterval(()=>{},1e9)':'null'},focusRowsHtml='',flightTo=null,sentMaxLevel=2,warmSent='x',rswFor=sel,paints=0,renders=0,depletedNow={list:[]};
  const TOUR_MS=45000,tourStep=()=>{},focusPaint=()=>{paints++;},render=()=>{renders++;};
  let pick=name=>{wallEnd(false);log.push({pick:name});sel=name;window.atlasFreeCamera=false;},setMode=m=>{mode=m;};
  ${live}${state}${code}
  return {start:wallStart,end:wallEnd,toggle:wallToggle,sync:wallSync,message:wallMessage,names:wallNames,on:()=>!!wall,label:()=>focusState(),link:()=>{wallLinked=true;},
   press:wallPress,frameKey:wallFrameKey,neighbour:wallNeighbour,rects:wallRects,prefs:wallPrefs,prefsRead:wallPrefsRead,linkRead:wallLinkRead,linkWrite:wallLinkWrite,layoutTo:wallLayout,
   wall:()=>wall&&{layout:wall.layout,main:wall.main,focus:wall.focus,names:wall.names.slice(),hover:wall.hover},tiles:()=>new Map([...wallTiles].map(([n,t])=>[n,t])),root:wallRoot,tools:wallTools,keysOpened:()=>keysOpened,pin:wallPin,sharesAt:wallSharesAt,edges:wallEdges,ratioAt:wallRatioAt,grip:wallGrip,ghost:wallGhost,
   page:()=>({sel,free:window.atlasFreeCamera,other:window.atlasFollowOther,touring:!!tourTimer,sentMaxLevel,warmSent,rswFor,renders}),setMode:m=>setMode(m),stopTour:()=>clearInterval(tourTimer)};`)
  (S,VIEWER,window,st,()=>frame,(t:string)=>said.push(t),()=>{},{classList:classes},{classList:classes},log,(n:string)=>String(n),phone,{createElement:dom.createElement},hud,wallButton,store,()=>links.push(1),(f:Function)=>frames.push(f));
 // The viewer's report of the layout for the asked names, and the frame that shows it. Times are ms after the page's time origin.
 const grid=(names:string[],cols=2,w=500,h=300)=>names.map((name,i)=>({name,x:(i%cols)*(w+4),y:Math.floor(i/cols)*(h+4),w,h}));
 const laid=(rects:any[],more:any={})=>{api.message({viewerMultiLayout:{mode:'grid',main:null,focus:null,rects,animating:false,ms:0,at:performance.timeOrigin,...more}});for(const f of frames.splice(0))f(more.frameAt??0);};
 // The frame of the 3D view starts 48 px down the page and the frames' box 28 px down: a view at y is drawn at y + 20.
 api.root.rect={left:0,top:28,width:0,height:0};
 return {...api,log,said,S,VIEWER,window,phone,dom,store,frame,frames,hud,wallButton,links,grid,laid,multis:()=>log.filter(m=>'multi' in m),since:(n:number)=>log.slice(n)};
}
const inWorld=(name:string,more:any={})=>({name,inWorld:true,...more});
const opening=(names:string[],layout='grid',main=names[0],animate=true)=>[{multiChrome:false},{multiLayout:{mode:layout,main,gap:4,color:'#1e1e1e',animate}},{multi:names},{multiFocus:main}];

test('the wall asks for our accounts in the world: playing ones first, then name order, at most 16',()=>{
 const bots=[inWorld('Zed'),inWorld('Ann'),{name:'Away',inWorld:false,fresh:true},inWorld('Lab',{practice:true}),inWorld('Mid',{fresh:true}),inWorld('Bee',{fresh:true,action:'idle'}),inWorld('Cat',{fresh:true}),inWorld('bad<name>'),inWorld('ThirteenChars')];
 expect(fleetWall(bots).names()).toEqual(['Cat','Mid','Ann','Bee','Zed']);
 const many=Array.from({length:20},(_,i)=>inWorld('Bot'+String(i).padStart(2,'0'),{fresh:i>=17}));
 const w=fleetWall(many);expect(w.names()).toHaveLength(16);expect(w.names().slice(0,4)).toEqual(['Bot17','Bot18','Bot19','Bot00']);
 expect(w.start()).toBe(true);expect(w.multis()).toEqual([{multi:w.names()}]);
 expect(w.label()[0]).toBe('Wall · 0 of 16 shown');expect(w.label()[2]).toContain('16 of our 20 accounts');
});

test('the wall does not open with none of our accounts in the world, in the 2D map, or before the viewer is ready',()=>{
 const none=fleetWall([{name:'Away',inWorld:false}]);
 expect(none.start()).toBe(false);expect(none.on()).toBe(false);expect(none.log).toEqual([]);expect(none.said).toEqual(['None of our accounts is in the world. The wall has nothing to show.']);
 for(const start of [{mode:'2d'},{state:'loading'},{state:'unavailable'}]){const w=fleetWall([inWorld('Ann')],start);expect(w.start()).toBe(false);expect(w.log).toEqual([]);expect(w.said).toEqual([]);}
});

test('the wall opens with the layout first, then the names, then the focus; the viewer draws no names of its own',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')]);w.start();
 expect(w.log).toEqual(opening(['Ann','Bob']));
 expect(w.wall()).toEqual({layout:'grid',main:'Ann',focus:'Ann',names:['Ann','Bob'],hover:null});
 expect(w.tools.hidden).toBe(false);expect(w.said.at(-1)).toContain('double click to follow');
});

test('the wall asks again only when an account enters or leaves the world; the views that stay keep their order',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')]);w.start();
 w.sync();w.S.bots[1].fresh=true;w.sync();w.S.bots.reverse();w.sync();
 expect(w.multis()).toEqual([{multi:['Ann','Bob']}]);
 // A new account goes last, whatever its place in the page's own order.
 w.S.bots.push(inWorld('Aaa',{fresh:true}));w.sync();w.sync();
 expect(w.multis()).toEqual([{multi:['Ann','Bob']},{multi:['Ann','Bob','Aaa']}]);
 let mark=w.log.length;
 // The focused main view leaves: the next view in the order is the main view and has the focus.
 w.S.bots.find((b:any)=>b.name==='Ann').inWorld=false;w.sync();
 expect(w.since(mark)).toEqual([{multi:['Bob','Aaa']},{multiLayout:{main:'Bob'}},{multiFocus:'Bob'}]);
 expect(w.wall()).toMatchObject({main:'Bob',focus:'Bob',names:['Bob','Aaa']});
 // A view that is neither leaves: the main view and the focus stay.
 mark=w.log.length;w.S.bots.find((b:any)=>b.name==='Aaa').inWorld=false;w.sync();
 expect(w.since(mark)).toEqual([{multi:['Bob']}]);
 // The last account leaves: the wall closes and says why.
 mark=w.log.length;for(const b of w.S.bots)b.inWorld=false;w.sync();
 expect(w.on()).toBe(false);expect(w.since(mark)).toEqual([{multi:[]},{atlasFreeCamera:true}]);expect(w.said.at(-1)).toContain('The wall is closed');
});

test('when the last view of the order leaves as main, the view before it takes the main place',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob'),inWorld('Cat')]);w.start();
 w.laid(w.grid(['Ann','Bob','Cat'],3));w.press('3',false);w.press('Enter',false);
 expect(w.wall()).toMatchObject({main:'Cat',focus:'Cat'});
 w.S.bots.pop();w.sync();
 expect(w.wall()).toMatchObject({main:'Bob',focus:'Bob',names:['Ann','Bob']});
});

test('the wall status counts the views that show their player, from a viewer status for the asked list only',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob'),inWorld('Cat')]);w.start();
 w.message({viewerMulti:{names:['Ann','Bob','Cat'],shown:['Ann','Cat'],offline:[]}});expect(w.label()[0]).toBe('Wall · 2 of 3 shown');
 for(const bad of [{names:['Ann'],shown:['Ann'],offline:[]},{names:['Ann','Bob','Cat'],shown:'Ann',offline:[]},{names:['Ann','Bob','Cat'],shown:[1,2,3],offline:[]},{names:['Ann','Bob','Cat'],shown:['A','B','C','D'],offline:[]},null,'x'])w.message({viewerMulti:bad});
 expect(w.label()[0]).toBe('Wall · 2 of 3 shown');
 // A phone has a narrow switcher.
 w.phone.matches=true;expect(w.label()[0]).toBe('Wall · 2/3');
 // Each frame shows the state of its view: found, still being found, or not online.
 w.laid(w.grid(['Ann','Bob','Cat'],3));
 w.S.bots[0].fresh=true;w.S.bots[0].phaseShort='Fishing sharks';
 w.message({viewerMulti:{names:['Ann','Bob','Cat'],shown:['ann'],offline:['Cat','Eve']}});
 const t=w.tiles();
 expect([t.get('Ann').dot.className,t.get('Bob').dot.className,t.get('Cat').dot.className]).toEqual(['wall-dot on','wall-dot finding','wall-dot off']);
 expect([t.get('Ann').note.textContent,t.get('Bob').note.textContent,t.get('Cat').note.textContent]).toEqual(['Fishing sharks','Loading map…','Offline']);
});

test('a click on a view focuses it; a second click on the same view follows that account through pick()',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')],{sel:'Ann'});w.start();const mark=w.log.length;
 // A reply that names another account, or no view of the wall, is not a click.
 for(const bad of [{viewerMultiPick:'Eve',index:1},{viewerMultiPick:'Bob',index:5},{viewerMultiPick:'Bob',index:'1'},{viewerMultiPick:1,index:1},{index:1}])w.message(bad);
 expect(w.on()).toBe(true);expect(w.since(mark)).toEqual([]);
 w.message({viewerMultiPick:'bob',index:1});
 expect(w.since(mark)).toEqual([{multiFocus:'Bob'}]);expect(w.on()).toBe(true);expect(w.wall()).toMatchObject({focus:'Bob',main:'Ann'});
 // A click on another view starts again: one click each is no double click.
 w.message({viewerMultiPick:'Ann',index:0});w.message({viewerMultiPick:'Bob',index:1});
 expect(w.on()).toBe(true);expect(w.since(mark)).toEqual([{multiFocus:'Bob'},{multiFocus:'Ann'},{multiFocus:'Bob'}]);
 // Two slow clicks are two clicks.
 const now=Date.now;try{Date.now=()=>now()+5000;w.message({viewerMultiPick:'Bob',index:1});}finally{Date.now=now;}
 expect(w.on()).toBe(true);
 // The double click: the viewer keeps that view as its single view, the wall closes, then the page follows.
 const at=w.log.length;w.message({viewerMultiPick:'Bob',index:1});w.message({viewerMultiPick:'Bob',index:1});
 expect(w.since(at)).toEqual([{multiFocus:'Bob'},{multi:[]},{pick:'Bob'}]);expect(w.on()).toBe(false);expect(w.said.at(-1)).toBe('Now watching Bob');
 // The viewer build's own report of the same click finds no wall.
 const end=w.log.length;w.message({viewerMultiPick:'Bob',index:1});expect(w.log).toHaveLength(end);
 // The roof and prewarm messages start again from nothing.
 expect(w.page()).toMatchObject({sentMaxLevel:null,warmSent:''});
});

test('closing the wall returns to what the page followed, and the tour runs on',()=>{
 const followed=fleetWall([inWorld('Ann'),inWorld('Bob')],{sel:'Bob',touring:true});followed.start();
 expect(followed.page().touring).toBe(false);
 followed.window.atlasFreeCamera=true;const mark=followed.log.length;followed.end();
 expect(followed.since(mark)).toEqual([{multi:[]},{follow:'Bob'}]);
 expect(followed.page()).toMatchObject({sel:'Bob',free:false,other:null,touring:true,rswFor:'Bob'});followed.stopTour();
 expect(followed.tools.hidden).toBe(true);expect(followed.tiles().size).toBe(0);
 const free=fleetWall([inWorld('Ann')],{sel:'Ann',free:true});free.toggle();free.toggle();
 expect(free.log).toEqual([...opening(['Ann']),{multi:[]},{atlasFreeCamera:true}]);expect(free.page()).toMatchObject({free:true,renders:2});
 const other=fleetWall([inWorld('Ann')],{sel:'Ann',other:'Stranger'});other.start();other.end();
 expect(other.log.slice(-2)).toEqual([{multi:[]},{follow:'Stranger'}]);
 // The 3D view went away: nothing is left to tell.
 const lost=fleetWall([inWorld('Ann')],{sel:'Ann'});lost.start();lost.setMode('2d');
 expect(lost.on()).toBe(false);expect(lost.log).toEqual(opening(['Ann']));
});

test('a wall that the 3D view lost by itself opens again when the view is back; a new follow or the 2D button forgets it',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')],{sel:'Ann'});w.start();
 // The view fails: the page shows the 2D map and tries again (checking, loading, ready).
 w.VIEWER.state='unavailable';w.setMode('2d');
 expect(w.on()).toBe(false);
 w.VIEWER.state='loading';w.setMode('3d');
 expect(w.on()).toBe(false);
 let mark=w.log.length;
 w.VIEWER.state='ready';w.sync();
 expect(w.on()).toBe(true);expect(w.since(mark)).toEqual(opening(['Ann','Bob']));
 // A follow chosen while the view is away keeps the wall closed.
 w.VIEWER.state='unavailable';w.setMode('2d');w.end(false);
 w.VIEWER.state='ready';w.setMode('3d');
 expect(w.on()).toBe(false);
 // So does the 2D button.
 w.start();w.VIEWER.state='unavailable';w.setMode('2d');
 w.VIEWER.state='idle';w.sync();
 mark=w.log.length;
 w.VIEWER.state='ready';w.setMode('3d');
 expect(w.on()).toBe(false);expect(w.multis().length).toBeGreaterThan(0);expect(w.since(mark)).toEqual([]);
});

test('a lost wall opens again only for the follow it gave back',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')],{sel:'Ann'});w.start();
 w.VIEWER.state='unavailable';w.setMode('2d');
 // The page now follows someone else (a link, a watch): the wall does not come back over it.
 w.window.atlasFollowOther='Stranger';
 w.VIEWER.state='ready';w.setMode('3d');
 expect(w.on()).toBe(false);
});

test('a link with wall=1 opens the wall when the viewer is ready and an account is in the world',()=>{
 const w=fleetWall([inWorld('Ann')],{state:'loading'});w.link();w.sync();expect(w.on()).toBe(false);
 w.VIEWER.state='ready';w.sync();expect(w.on()).toBe(true);expect(w.multis()).toEqual([{multi:['Ann']}]);
 // With the live roster in and nobody of ours on it, the link opens no wall and the page says so once.
 const none=fleetWall([],{});none.window.atlasLiveRoster=()=>true;none.link();none.sync();none.sync();
 expect(none.on()).toBe(false);expect(none.said).toHaveLength(1);
 const link=shell.slice(shell.indexOf('  function writeLink(){'),shell.indexOf('  let questAccount=null;'));
 expect(link).toContain('if(wall||wallLinked)wallLinkWrite(q);');expect(link).toContain("['a','watch','cam','wall','wl','wm','track']");
 expect(shell).toContain("wallLinked=q.get('wall')==='1';wallLinkRead(q);");
});

test('the share link carries the layout and the main view, and a load of it opens the wall the same way',()=>{
 const bots=()=>[inWorld('Ann'),inWorld('Bob'),inWorld('Cat')];
 const w=fleetWall(bots());w.start();w.laid(w.grid(['Ann','Bob','Cat'],3));
 w.press('ArrowRight',false);w.press('Enter',false);w.press(' ',false);
 expect(w.wall()).toMatchObject({layout:'main',main:'Bob'});expect(w.links.length).toBeGreaterThan(0);
 const q=new URLSearchParams({p:'fleet'});w.linkWrite(q);
 expect(q.toString()).toBe('p=fleet&wall=1&wl=main&wm=Bob');
 const loaded=fleetWall(bots());loaded.linkRead(new URLSearchParams(q.toString()));loaded.start();
 expect(loaded.log).toEqual(opening(['Ann','Bob','Cat'],'main','Bob'));
 // A value that is no layout or no name is dropped; a main view that is not in the world gives the first view.
 const bad=fleetWall(bots());bad.linkRead(new URLSearchParams('wall=1&wl=spiral&wm=%3Cb%3E'));bad.start();
 expect(bad.log).toEqual(opening(['Ann','Bob','Cat']));
 const gone=fleetWall(bots());gone.linkRead(new URLSearchParams('wall=1&wl=focus&wm=Zed'));gone.start();
 expect(gone.log).toEqual(opening(['Ann','Bob','Cat'],'focus','Ann'));
});

test('the layout, the main view and a hand-made order stay in the browser storage',()=>{
 const bots=()=>[inWorld('Ann'),inWorld('Bob'),inWorld('Cat'),inWorld('Dan')],store=fakeStore();
 const w=fleetWall(bots(),{store});w.start();w.laid(w.grid(['Ann','Bob','Cat','Dan']));
 expect(store.data['atlas-wall']).toBeUndefined();
 w.press('f',false);
 expect(JSON.parse(store.data['atlas-wall'])).toEqual({layout:'focus',main:'Ann',order:[],ratio:0.62,locked:[],shares:{grid:{rows:[],cols:[]},columns:{rows:[],cols:[]}},strip:0});
 w.press('f',false);w.laid(w.grid(['Ann','Bob','Cat','Dan']));
 // Dan goes to Bob's place: the order is now the user's.
 w.press('4',false);w.press('ArrowUp',true);
 expect(JSON.parse(store.data['atlas-wall'])).toEqual({layout:'grid',main:'Ann',order:['Ann','Dan','Cat','Bob'],ratio:0.62,locked:[],shares:{grid:{rows:[],cols:[]},columns:{rows:[],cols:[]}},strip:0});
 w.end();
 // The next wall, with one account gone and one new: the stored order, then the new account.
 const next=fleetWall([inWorld('Eve'),inWorld('Dan'),inWorld('Cat'),inWorld('Ann')],{store});next.start();
 expect(next.log).toEqual(opening(['Ann','Dan','Cat','Eve']));
 // Storage that fails, or holds something else, leaves the wall as a grid in the page's order.
 const broken=fleetWall(bots(),{store:{getItem(){throw Error('denied');},setItem(){throw Error('denied');}}});
 broken.start();broken.press(' ',false);expect(broken.wall()).toMatchObject({layout:'main'});
 for(const text of ['{','null','[1]','{"layout":"spiral","main":"<b>","order":["Ann",5,"<i>"]}']){
  const odd=fleetWall(bots(),{store:fakeStore({'atlas-wall':text})});odd.start();expect(odd.log).toEqual(opening(['Ann','Bob','Cat','Dan']));
 }
 expect(w.prefsRead('{"layout":"columns","main":"IronHaggis","order":["Bob","IronHaggis"]}')).toEqual({layout:'columns',main:'IronHaggis',order:['Bob','IronHaggis'],ratio:0.62,locked:[],shares:{grid:{rows:[],cols:[]},columns:{rows:[],cols:[]}},strip:0});
 expect(w.prefsRead('{"ratio":0.7,"locked":["Bob",5,"<i>"]}')).toMatchObject({ratio:0.7,locked:['bob']});
 expect(w.prefsRead('{"ratio":0.95}')).toMatchObject({ratio:0.62});
});

// A pointer on a title strip, at page coordinates. The frame of the 3D view starts 48 px down the page.
const stripDrag=(w:any,name:string,to:{x:number,y:number}|null,from={x:20,y:58})=>{
 const strip=w.tiles().get(name).strip,ev=(x:number,y:number)=>({button:0,pointerId:7,clientX:x,clientY:y,target:{closest:()=>null}});
 strip.listeners.pointerdown(ev(from.x,from.y));
 if(to){strip.listeners.pointermove(ev(to.x,to.y));strip.listeners.pointerup(ev(to.x,to.y));}else strip.listeners.pointerup(ev(from.x,from.y));
};

test('a drag of a title strip onto another view swaps the two views; a short move stays a click',()=>{
 const names=['Ann','Bob','Cat','Dan'],w=fleetWall(names.map(n=>inWorld(n)));w.start();w.laid(w.grid(names));
 // 3 px is not a drag: nothing is sent and the label stays hidden.
 let mark=w.log.length;stripDrag(w,'Ann',{x:22,y:60});
 expect(w.since(mark)).toEqual([]);expect(w.ghost.hidden).toBe(true);
 // Bob (top right) dragged onto Cat (bottom left): Bob and Cat change places and Bob has the focus.
 mark=w.log.length;stripDrag(w,'Bob',{x:100,y:48+304+100},{x:520,y:58});
 expect(w.since(mark)).toEqual([{multiFocus:'Bob'},{multiOrder:['Ann','Cat','Bob','Dan']}]);
 expect(w.wall()).toMatchObject({names:['Ann','Cat','Bob','Dan'],focus:'Bob',main:'Ann'});expect(w.ghost.hidden).toBe(true);
 // A view dropped on the first place becomes the main view.
 w.laid(w.grid(['Ann','Cat','Bob','Dan']));mark=w.log.length;stripDrag(w,'Dan',{x:100,y:48+100},{x:520,y:48+304+10});
 expect(w.since(mark)).toEqual([{multiFocus:'Dan'},{multiOrder:['Dan','Cat','Bob','Ann']},{multiLayout:{main:'Dan'}}]);
 // A drop outside every view moves nothing.
 w.laid(w.grid(['Dan','Cat','Bob','Ann']));mark=w.log.length;stripDrag(w,'Cat',{x:5000,y:5000},{x:520,y:58});
 expect(w.since(mark)).toEqual([]);
});

test('a pinned view keeps its place: no drag, swap or new main view moves it, and it returns to its place',()=>{
 const names=['Ann','Bob','Cat','Dan'],store=fakeStore(),w=fleetWall(names.map(n=>inWorld(n)),{store});w.start();w.laid(w.grid(names));
 w.press('2',false);w.press('p',false);
 expect(w.tiles().get('Bob').pin.attrs['aria-pressed']).toBe('true');expect(w.tiles().get('Bob').el.className).toContain('wall-locked');
 expect(JSON.parse(store.data['atlas-wall']).locked).toEqual(['bob']);
 // Bob does not move by a drag, as the source or as the target, by Shift and an arrow, or by Enter.
 let mark=w.log.length;stripDrag(w,'Bob',{x:100,y:48+304+100},{x:520,y:58});stripDrag(w,'Cat',{x:600,y:100},{x:20,y:48+304+10});
 w.press('ArrowLeft',true);w.press('Enter',false);
 expect(w.since(mark)).toEqual([]);expect(w.wall()!.names).toEqual(names);
 // Ann leaves the world: Bob stays the second view, and the next view takes the first place.
 w.S.bots.splice(0,1);mark=w.log.length;w.sync();
 expect(w.since(mark)).toEqual([{multi:['Cat','Bob','Dan']},{multiOrder:['Cat','Bob','Dan']},{multiLayout:{main:'Cat'}}]);
 // The pin on the title strip takes the pin off.
 w.tiles().get('Bob').strip.listeners.click({target:{closest:(q:string)=>q==='.wall-pin'?{}:null}});
 expect(JSON.parse(store.data['atlas-wall']).locked).toEqual([]);
});

test('the gap of the Main and stack layout sizes the main view between 50 and 80 percent, with stops',()=>{
 expect(w0.ratioAt(0,1000,false)).toBe(0.5);expect(w0.ratioAt(990,1000,false)).toBe(0.8);
 // 624 px of 1000 is within 1.2 percent of the first share; with Alt the pointer's own share is taken.
 expect(w0.ratioAt(626,1000,false)).toBe(0.62);expect(w0.ratioAt(700,1000,true)).toBe(0.701);expect(w0.ratioAt(668,1000,false)).toBe(0.667);
 const names=['Ann','Bob','Cat'],store=fakeStore(),w=fleetWall(names.map(n=>inWorld(n)),{store});w.start();w.press(' ',false);
 w.laid([{name:'Ann',x:0,y:0,w:647,h:757},{name:'Bob',x:651,y:0,w:397,h:376},{name:'Cat',x:651,y:380,w:397,h:377}]);
 expect(w.grip.hidden).toBe(false);expect(w.grip.dataset.side).toBe('col');expect(w.grip.style.left).toBe('644px');
 const ev=(x:number)=>({button:0,pointerId:3,clientX:x,clientY:300,altKey:false});
 let mark=w.log.length;w.grip.listeners.pointerdown(ev(649));w.grip.listeners.pointermove(ev(786));for(const f of w.frames.splice(0))f(0);w.grip.listeners.pointerup(ev(786));
 expect(w.since(mark)).toEqual([{multiLayout:{animate:false}},{multiLayout:{ratio:0.75}},{multiLayout:{ratio:0.75,animate:true}}]);
 expect(JSON.parse(store.data['atlas-wall']).ratio).toBe(0.75);
 // The next wall opens with that share. In another layout there is no grip.
 w.end();const next=fleetWall(names.map(n=>inWorld(n)),{store});next.start();
 expect(next.log[1]).toEqual({multiLayout:{mode:'main',main:'Ann',gap:4,ratio:0.75,color:'#1e1e1e',animate:true}});
 next.press(' ',false);next.laid(next.grid(names));expect(next.grip.hidden).toBe(true);
});
const w0=fleetWall([inWorld('Ann')]);

test('wall follows the display name but selects the original account on a viewer click',()=>{
 const w=fleetWall([inWorld('Alpha_Test',{fresh:true}),inWorld('Beta')]);w.start();
 expect(w.log).toEqual(opening(['Alpha Test','Beta']));
 w.laid(w.grid(['Alpha Test','Beta']));
 w.message({viewerMultiPick:'Alpha Test',index:0});w.message({viewerMultiPick:'Alpha Test',index:0});
 expect(w.log.at(-1)).toEqual({pick:'Alpha_Test'});
});

test('the main account and IronHaggis go to the viewer and come back by name',()=>{
 const store=fakeStore(),w=fleetWall([inWorld('Haggis',{fresh:true}),inWorld('IronHaggis'),inWorld('Ann')],{store});w.start();
 expect(w.log).toEqual(opening(['Haggis','Ann','IronHaggis']));
 w.laid(w.grid(['Haggis','Ann','IronHaggis']));
 expect([...w.tiles().values()].map((t:any)=>t.name.textContent)).toEqual(['Haggis','Ann','IronHaggis']);
 w.message({viewerMultiPick:'IronHaggis',index:2});w.message({viewerMultiPick:'IronHaggis',index:2});
 expect(w.log.slice(-3)).toEqual([{multiFocus:'IronHaggis'},{multi:[]},{pick:'IronHaggis'}]);
 expect(w.said.at(-1)).toBe('Now watching IronHaggis');
 expect(JSON.stringify([w.log,store.data])).not.toContain('⟦');
 // The page takes the name from its own list: text in a reply never becomes a follow target.
 const own=fleetWall([inWorld('Ann'),inWorld('Bob')]);own.start();own.message({viewerMultiPick:'Bob',index:1});own.message({viewerMultiPick:'Bob',index:1});
 expect(own.log.at(-1)).toEqual({pick:'Bob'});
});

test('the focus moves to the view next to it in the direction of the key',()=>{
 const w=fleetWall([inWorld('Ann')]);
 // 3 x 3 grid of 300 x 200 views, 4 px apart. Views: 0 1 2 / 3 4 5 / 6 7 8.
 const g=Array.from({length:9},(_,i)=>({x:(i%3)*304,y:Math.floor(i/3)*204,w:300,h:200}));
 expect([w.neighbour(g,4,'left'),w.neighbour(g,4,'right'),w.neighbour(g,4,'up'),w.neighbour(g,4,'down')]).toEqual([3,5,1,7]);
 expect([w.neighbour(g,0,'left'),w.neighbour(g,0,'up'),w.neighbour(g,8,'right'),w.neighbour(g,8,'down')]).toEqual([-1,-1,-1,-1]);
 expect(w.neighbour(g,9,'left')).toBe(-1);
 // Main and stack: a 600 px main view, then two columns of three views. Right of the main view is the stack view
 // level with its centre; left of any stack view in the first column is the main view.
 const m=[{x:0,y:0,w:600,h:608},...Array.from({length:6},(_,i)=>({x:604+(i%2)*154,y:Math.floor(i/2)*204,w:150,h:200}))];
 expect(w.neighbour(m,0,'right')).toBe(3);expect([1,3,5].map(i=>w.neighbour(m,i,'left'))).toEqual([0,0,0]);
 expect(w.neighbour(m,2,'left')).toBe(1);expect(w.neighbour(m,2,'down')).toBe(4);expect(w.neighbour(m,0,'down')).toBe(-1);
 // A stretched last row: down from the middle column goes to the view under it, and up comes back to a view over it.
 const s=[...g.slice(0,6),{x:0,y:408,w:452,h:200},{x:456,y:408,w:452,h:200}];
 expect([w.neighbour(s,3,'down'),w.neighbour(s,4,'down'),w.neighbour(s,5,'down')]).toEqual([6,6,7]);
 expect(w.neighbour(s,7,'up')).toBe(5);
 // With no view level with the start, the nearest view past the edge is taken.
 expect(w.neighbour([{x:0,y:0,w:100,h:100},{x:104,y:104,w:100,h:100}],0,'right')).toBe(1);
});

test('the keys of the wall: each command is one message, in the order the viewer needs',()=>{
 const names=['Ann','Bob','Cat','Dan'],w=fleetWall(names.map(n=>inWorld(n)));w.start();w.laid(w.grid(names));
 const sent=(act:()=>void)=>{const mark=w.log.length;act();return w.since(mark);};
 // Arrows and h j k l move the focus; an edge stops it; 1 to 9 pick a view by its place.
 expect(sent(()=>w.press('ArrowRight',false))).toEqual([{multiFocus:'Bob'}]);
 expect(sent(()=>w.press('j',false))).toEqual([{multiFocus:'Dan'}]);
 expect(sent(()=>w.press('h',false))).toEqual([{multiFocus:'Cat'}]);
 expect(sent(()=>w.press('k',false))).toEqual([{multiFocus:'Ann'}]);
 expect(sent(()=>w.press('ArrowLeft',false))).toEqual([]);expect(sent(()=>w.press('l',false))).toEqual([{multiFocus:'Bob'}]);
 expect(sent(()=>w.press('3',false))).toEqual([{multiFocus:'Cat'}]);expect(sent(()=>w.press('9',false))).toEqual([]);
 // Enter makes the focused view the main view.
 expect(sent(()=>w.press('Enter',false))).toEqual([{multiLayout:{main:'Cat'}}]);
 // Space steps through the layouts, Shift+Space steps back.
 expect(sent(()=>w.press(' ',false))).toEqual([{multiLayout:{mode:'main'}}]);
 expect(sent(()=>w.press(' ',false))).toEqual([{multiLayout:{mode:'focus'}}]);
 expect(sent(()=>w.press(' ',true))).toEqual([{multiLayout:{mode:'main'}}]);
 // f puts the focused view at full size in the same move, and returns to the layout before.
 w.press('2',false);
 expect(sent(()=>w.press('f',false))).toEqual([{multiLayout:{mode:'focus',main:'Ann'}}]);
 expect(sent(()=>w.press('F',false))).toEqual([{multiLayout:{mode:'main'}}]);
 expect(w.wall()).toMatchObject({layout:'main',main:'Ann',focus:'Ann',names});
 // Shift and a direction swap two views. Order first, then the main view when the first place changed.
 w.laid([{name:'Ann',x:0,y:0,w:600,h:600},{name:'Bob',x:604,y:0,w:300,h:198},{name:'Cat',x:604,y:202,w:300,h:198},{name:'Dan',x:604,y:404,w:300,h:196}]);
 w.press('ArrowRight',false);
 expect(w.wall()!.focus).toBe('Cat');
 expect(sent(()=>w.press('ArrowUp',true))).toEqual([{multiOrder:['Ann','Cat','Bob','Dan']}]);
 // The rectangles are those of the old order until the viewer reports: a second swap waits for them.
 expect(sent(()=>w.press('ArrowLeft',true))).toEqual([]);
 w.laid([{name:'Ann',x:0,y:0,w:600,h:600},{name:'Cat',x:604,y:0,w:300,h:198},{name:'Bob',x:604,y:202,w:300,h:198},{name:'Dan',x:604,y:404,w:300,h:196}]);
 expect(sent(()=>w.press('H',true))).toEqual([{multiOrder:['Cat','Ann','Bob','Dan']},{multiLayout:{main:'Cat'}}]);
 expect(w.wall()).toMatchObject({main:'Cat',focus:'Cat',names:['Cat','Ann','Bob','Dan']});
 // Other keys are not the wall's, and no key is while the wall is closed.
 expect(w.press('x',false)).toBe(false);expect(w.press('Tab',false)).toBe(false);
 // Enter on the main view follows that account.
 expect(sent(()=>w.press('Enter',false))).toEqual([{multiFocus:'Cat'},{multi:[]},{pick:'Cat'}]);
 expect(w.on()).toBe(false);expect(w.press('Enter',false)).toBe(false);expect(w.press(' ',false)).toBe(false);
});

test('keys pressed in the viewer frame do the same, and \\ and Escape open and close the wall',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')]);
 w.frameKey({key:'\\'});expect(w.on()).toBe(true);w.laid(w.grid(['Ann','Bob']));
 w.message({atlasWallKey:{key:'ArrowRight',shift:false}});expect(w.wall()!.focus).toBe('Bob');
 w.message({atlasWallKey:{key:' ',shift:false}});expect(w.wall()!.layout).toBe('main');
 for(const bad of [{key:5},{key:'ArrowLeftArrowLeft'},null,'ArrowLeft',{shift:true}])w.message({atlasWallKey:bad});
 expect(w.wall()).toMatchObject({focus:'Bob',layout:'main'});
 // The open and close keys are the page's own: wallMessage leaves them to the one handler.
 w.message({atlasWallKey:{key:'Escape'}});w.message({atlasWallKey:{key:'\\'}});expect(w.on()).toBe(true);
 w.frameKey({key:'Escape'});expect(w.on()).toBe(false);
 w.frameKey(undefined);w.frameKey({key:'Enter'});expect(w.on()).toBe(false);
 // A wall button that is hidden (2D map) or disabled (viewer loading) does not open by key.
 w.wallButton.disabled=true;w.frameKey({key:'\\'});expect(w.on()).toBe(false);
 expect(shell).toContain("if(window.atlasWallOn?.()&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)&&!((/^(?:BUTTON|A|SUMMARY)$/.test(e.target.tagName)||e.target.getAttribute?.('role')==='button')&&(e.key==='Enter'||e.key===' '))&&wallPress(e.key,e.shiftKey)){e.preventDefault();e.stopPropagation();return;}");
 expect(shell).toContain('wallMessage(e.data);wallFrameKey(e.data.atlasWallKey);');
});

test('the page draws a frame over each view at the rectangle the viewer reports, moved to page pixels',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob'),inWorld('Cat')]);w.start();
 expect(w.tiles().size).toBe(0);
 // The harness puts the 3D view 20 px under the top of the frames' box: a view at y is drawn at y + 20.
 const rects=[{name:'Ann',x:0,y:0,w:522,h:376},{name:'Bob',x:526,y:0,w:522,h:376},{name:'Cat',x:0,y:380,w:1048,h:377}];
 w.laid(rects);
 const tile=(n:string)=>w.tiles().get(n).el.style,box=(n:string)=>[tile(n).left,tile(n).top,tile(n).width,tile(n).height];
 expect(box('Ann')).toEqual(['0px','20px','522px','376px']);expect(box('Bob')).toEqual(['526px','20px','522px','376px']);expect(box('Cat')).toEqual(['0px','400px','1048px','377px']);
 expect(w.root.children.filter((e:any)=>e.className.includes('wall-tile'))).toHaveLength(3);
 expect(w.root.className).toContain('still');
 // The marks: the focused view, the main view, the place numbers, and the view under the pointer.
 expect(w.tiles().get('Ann').el.className).toBe('wall-tile wall-focus wall-main');expect(w.tiles().get('Bob').el.className).toBe('wall-tile');
 expect(['Ann','Bob','Cat'].map(n=>w.tiles().get(n).num.textContent)).toEqual(['1','2','3']);
 w.message({viewerMultiHover:1});expect(w.tiles().get('Bob').el.className).toBe('wall-tile wall-hover');
 w.message({viewerMultiHover:-1});expect(w.tiles().get('Bob').el.className).toBe('wall-tile');
 w.message({viewerMultiHover:'1'});w.message({viewerMultiHover:1.5});expect(w.wall()!.hover).toBe(null);
 // A report is taken only whole: every asked name in the asked order, numbers in range, the flags of a report.
 const before=tile('Ann').left,moved=rects.map(r=>({...r,x:r.x+7}));
 for(const bad of [moved.slice(0,2),[moved[1],moved[0],moved[2]],moved.map((r,i)=>i?r:{...r,x:NaN}),moved.map((r,i)=>i?r:{...r,w:-5}),moved.map((r,i)=>i?r:{...r,y:1e6}),moved.map((r,i)=>i?r:{...r,name:5}),'x',null])w.laid(bad as any);
 w.laid(moved,{animating:'yes'});w.laid(moved,{ms:-1});w.laid(moved,{ms:5000,animating:true});w.laid(moved,{at:'now'});
 expect(tile('Ann').left).toBe(before);
 // A strip takes the pointer: a click focuses the view, a second click or the open button follows the account.
 const strip=w.tiles().get('Cat').strip;
 strip.listeners.click({target:{closest:()=>null}});expect(w.wall()!.focus).toBe('Cat');expect(w.on()).toBe(true);
 strip.listeners.click({target:{closest:()=>null}});expect(w.on()).toBe(false);expect(w.log.at(-1)).toEqual({pick:'Cat'});
 w.start();w.laid(rects);
 w.tiles().get('Bob').strip.listeners.click({target:{closest:(q:string)=>q==='.wall-open'?{}:null}});expect(w.log.slice(-3)).toEqual([{multiFocus:'Bob'},{multi:[]},{pick:'Bob'}]);
 expect(w.tiles().size).toBe(0);
});

test('a frame moves with the viewer: the same time and curve, started as far in as the move is at that frame',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')]);w.start();
 w.laid(w.grid(['Ann','Bob']));
 // The viewer started a 240 ms move 1000 ms after the page's time origin; the next page frame is at 1050 ms.
 const to=[{name:'Ann',x:504,y:0,w:500,h:300},{name:'Bob',x:0,y:0,w:500,h:300}];
 w.laid(to,{animating:true,ms:240,at:performance.timeOrigin+1000,frameAt:1050});
 const ann=w.tiles().get('Ann').el.style;
 expect(w.root.className).not.toContain('still');expect(w.root.style['--wall-ms']).toBe('240ms');
 expect([ann.left,ann.top,ann.transitionDelay]).toEqual(['504px','20px','-50ms']);
 // A report that is older than the move is long, or from a clock ahead of the page's, stays inside the move.
 w.laid(to,{animating:true,ms:240,at:performance.timeOrigin,frameAt:9000});expect(ann.transitionDelay).toBe('-240ms');
 w.laid(to,{animating:true,ms:240,at:performance.timeOrigin+500,frameAt:100});expect(ann.transitionDelay).toBe('-0ms');
 // The end of the move: the frames are set on the rectangles with no transition.
 w.laid(to,{animating:false,ms:0,at:performance.timeOrigin+1240,frameAt:1250});
 expect(w.root.className).toContain('still');expect(ann.transitionDelay).toBe('');
 // Two reports before one frame: the frame shows the last one.
 w.message({viewerMultiLayout:{mode:'grid',main:null,focus:null,rects:w.grid(['Ann','Bob']),animating:true,ms:240,at:performance.timeOrigin+2000}});
 w.laid(to,{animating:true,ms:240,at:performance.timeOrigin+2010,frameAt:2020});
 expect([ann.left,ann.transitionDelay]).toEqual(['504px','-10ms']);
});

test('a new view gets a frame that grows in, and the frame of a view that left shrinks out',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')]);w.start();w.laid(w.grid(['Ann','Bob']));
 const bob=w.tiles().get('Bob').el;
 w.S.bots[1].inWorld=false;w.S.bots.push(inWorld('Cat'));w.sync();
 expect(w.multis().at(-1)).toEqual({multi:['Ann','Cat']});
 // Until the viewer reports the new layout the frames stay.
 expect(bob.parent).toBe(w.root);
 w.laid(w.grid(['Ann','Cat']),{animating:true,ms:240,at:performance.timeOrigin+100,frameAt:110});
 // Bob's frame (504, 20, 500 x 300) shrinks to 0.6 of its size about its centre and fades, as the view does.
 expect(w.tiles().has('Bob')).toBe(false);expect(bob.className).toContain('out');
 expect([bob.style.left,bob.style.top,bob.style.width,bob.style.height,bob.style['--wall-fade'],bob.style.transitionDelay]).toEqual(['604px','80px','300px','180px','0','-10ms']);
 const cat=w.tiles().get('Cat').el;
 expect([cat.style.left,cat.style.top,cat.style.width,cat.style['--wall-fade'],cat.style.transitionDelay]).toEqual(['504px','20px','500px','1','-10ms']);
 expect(w.tiles().get('Cat').name.textContent).toBe('Cat');
});

test('with reduced motion the viewer is told not to move the views and the frames have no transition',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')],{still:true});w.start();
 expect(w.log).toEqual(opening(['Ann','Bob'],'grid','Ann',false));
 w.laid(w.grid(['Ann','Bob']),{animating:true,ms:240,at:performance.timeOrigin+100,frameAt:110});
 expect(w.root.className).toContain('still');expect(w.tiles().get('Ann').el.style.transitionDelay).toBe('');
 const css=readFileSync(new URL('./client-shell.css',import.meta.url),'utf8');
 expect(css).toContain('@media(prefers-reduced-motion:reduce){.wall-tile,.wall-tile::after{transition:none!important}}');
 expect(css).toContain('--wall-ease:cubic-bezier(.3333,1,.6667,1)');expect(css).toContain('.wall-chrome.still .wall-tile{transition:none}');
 // The frames move with properties that the page's own frames drive, so the move starts in the frame it is set in.
 expect(css).toContain("@property --wall-fade{syntax:'<number>';inherits:false;initial-value:1}");
 expect(css).toMatch(/\.wall-tile\{[^}]*transition:left var\(--wall-ms\) var\(--wall-ease\),top [^}]*,--wall-fade var\(--wall-ms\) var\(--wall-ease\)\}/);
});

test('the layout switcher shows the layout, and one button steps through the layouts on a narrow title bar',()=>{
 const w=fleetWall([inWorld('Ann'),inWorld('Bob')]);
 expect(w.tools.hidden).toBe(true);expect(w.wallButton.next).toBe(w.tools);
 w.start();
 const buttons=w.dom.byClass('wall-layout'),cycle=w.dom.byClass('wall-cycle')[0],helpButton=w.dom.byClass('wall-help-button')[0];
 expect(buttons.map((b:any)=>[b.dataset.wallLayout,b.attrs['aria-pressed']])).toEqual([['grid','true'],['main','false'],['focus','false'],['columns','false']]);
 const click=(b:any)=>w.tools.listeners.click({target:{closest:()=>b},stopPropagation:()=>{}});
 let mark=w.log.length;click(buttons[3]);
 expect(w.since(mark)).toEqual([{multiLayout:{mode:'columns'}}]);expect(buttons.map((b:any)=>b.attrs['aria-pressed'])).toEqual(['false','false','false','true']);
 mark=w.log.length;click(buttons[3]);expect(w.since(mark)).toEqual([]);
 click(cycle);expect(w.wall()!.layout).toBe('grid');expect(cycle.title).toContain('Grid');
 // The key list is in the Info plugin. Its button and ? open it there while the wall is on.
 expect(w.keysOpened()).toBe(0);click(helpButton);expect(w.keysOpened()).toBe(1);
 w.press('?',false);expect(w.keysOpened()).toBe(2);w.end();w.press('?',false);expect(w.keysOpened()).toBe(2);
 expect(shell).not.toContain('wall-help\'');
 for(const row of ["keys('Shift','Arrow')","keys('Enter')","keys('Space')","ptr('Double click')","keys('Esc')"])expect(shell).toContain('infoRow('+row);
 const css=readFileSync(new URL('./client-shell.css',import.meta.url),'utf8');
 expect(css).toContain('@media(max-width:740px){.client-title .focus .wall-tools .wall-layout{display:none}.client-title .focus .wall-tools .wall-cycle{display:grid}');
 expect(shell).toContain("infoRow(keys('\\\\'),'our accounts side by side',true)");
});

test('while the wall is open the page sends no step, roof, prewarm or follow message',()=>{
 const step=focusStepper([{name:'Ann',inWorld:true},{name:'Bob',inWorld:true}],'Ann',{atlasWallOn:()=>true});step.step(1);step.step(-1);expect(step.picks).toEqual([]);
 const page=readFileSync(new URL('./index.html',import.meta.url),'utf8');
 expect(page).toContain("function syncRoofs(){if(mode!=='3d'||VIEWER.state!=='ready'||window.atlasWallOn?.())return;");
 expect(page.match(/&&!window\.atlasWallOn\?\.\(\)\)\{(?:rswFor|followedLive)=sel;/g)).toHaveLength(2);
 expect(shell).toContain("  function warmPlaces(first){\n    if(wall||mode!=='3d'||VIEWER.state!=='ready')return;");
 expect(shell).toContain('if(e.data?.viewerTiming&&!wall)focusLanded();');
 expect(shell).toContain('const stuck=!!wall||');
 expect(readFileSync(new URL('./map-shell.js',import.meta.url),'utf8')).toMatch(/if\s*\(\s*typeof name\s*!==\s*['"]string['"]\s*\|\|\s*!S\?\.bots\s*\|\|\s*window\.atlasWallOn\?\.\(\)\s*\)\s*return;/);
});

test('a gap between rows or columns of the grid sizes its two neighbours; the strip of the focus layout has a gap too',()=>{
 // The neighbours share their space again, the others keep theirs; near the middle the gap stops there.
 expect(w0.sharesAt([300,300,300],0,150,false)).toEqual([0.5,0.1667,0.3333]);
 expect(w0.sharesAt([500,500],0,8,false)).toEqual([0.5,0.5]);expect(w0.sharesAt([500,500],0,8,true)).toEqual([0.508,0.492]);
 expect(w0.sharesAt([500,500],0,900,false)).toEqual([0.85,0.15]);
 const names=['Ann','Bob','Cat','Dan'],store=fakeStore(),w=fleetWall(names.map(n=>inWorld(n)),{store});w.start();w.laid(w.grid(names));
 // Two rows and two columns: one gap of each kind.
 const shown=()=>w.edges.filter((e:any)=>!e.hidden).map((e:any)=>[e.gap.kind,e.dataset.side,e.style.left,e.style.top]);
 expect(shown()).toEqual([['rows','row','0px','317px'],['cols','col','497px','20px']]);
 const col=w.edges[1],ev=(x:number,y:number)=>({button:0,pointerId:4,clientX:x,clientY:y,altKey:false});
 let mark=w.log.length;col.listeners.pointerdown(ev(502,200));col.listeners.pointermove(ev(602,200));for(const f of w.frames.splice(0))f(0);col.listeners.pointerup(ev(602,200));
 expect(w.since(mark)).toEqual([{multiLayout:{animate:false}},{multiLayout:{cols:[0.6,0.4]}},{multiLayout:{cols:[0.6,0.4],animate:true}}]);
 expect(JSON.parse(store.data['atlas-wall']).shares.grid).toEqual({rows:[],cols:[0.6,0.4]});
 // Another layout gets its own sizes, and the grid gets its sizes back.
 mark=w.log.length;w.press(' ',false);
 expect(w.since(mark)).toEqual([{multiLayout:{mode:'main',rows:[],cols:[],strip:0}}]);
 mark=w.log.length;w.layoutTo('grid');
 expect(w.since(mark)).toEqual([{multiLayout:{mode:'grid',rows:[],cols:[0.6,0.4],strip:0}}]);
 // The focus layout: the gap over the strip gives the strip 10 to 45 percent of the height.
 w.layoutTo('focus');w.laid([{name:'Ann',x:0,y:0,w:1048,h:632},{name:'Bob',x:0,y:636,w:346,h:121},{name:'Cat',x:350,y:636,w:347,h:121},{name:'Dan',x:701,y:636,w:347,h:121}]);
 expect(shown()).toEqual([['strip','row','0px','649px']]);
 const strip=w.edges[0];mark=w.log.length;strip.listeners.pointerdown(ev(300,682));strip.listeners.pointermove(ev(300,48+757-229));for(const f of w.frames.splice(0))f(0);strip.listeners.pointerup(ev(300,48+757-229));
 expect(w.since(mark)).toEqual([{multiLayout:{animate:false}},{multiLayout:{strip:0.3}},{multiLayout:{strip:0.3,animate:true}}]);
 // The next wall opens with the stored sizes.
 w.end();const next=fleetWall(names.map(n=>inWorld(n)),{store});next.start();
 expect(next.log[1]).toEqual({multiLayout:{mode:'focus',main:'Ann',gap:4,rows:[],cols:[],strip:0.3,color:'#1e1e1e',animate:true}});
});

test('logins, logouts and rank moves become chat lines after the first snapshot',()=>{
 const code=shell.slice(shell.indexOf('  const worldSeen=new Map()'),shell.indexOf('  function levelUps(){'));
 const chat:any[]=[],S:any={bots:[{name:'A',inWorld:true},{name:'B',inWorld:false}],boards:[{board:'Fishing',best:{rank:5,name:'A'}}]};
 let renders=0;
 const moments=new Function('S','chat','safeName','renderChat',`${code};return moments;`)(S,chat,String,()=>renders++);
 moments();expect(chat).toEqual([]);
 S.bots[0].inWorld=false;S.bots[1].inWorld=true;S.boards[0].best.rank=3;moments();
 expect(chat.map(r=>r.kind+':'+r.text)).toEqual(['Private:B has logged in.','Private:A has logged out.','Game:A is now rank 3 on Fishing (up from 5).']);
 expect(renders).toBe(1);
 moments();expect(chat.length).toBe(3);
 S.bots=['a','b','c','d','e'].map(name=>({name,inWorld:false}));moments();for(const b of S.bots)b.inWorld=true;moments();
 expect(chat.at(-1).text).toBe('5 accounts have logged in.');
});

test('!price answers from the market, then from the item value',()=>{
 const code=shell.slice(shell.indexOf('  function priceLine(q){'),shell.indexOf('  function chatLookup(text){'));
 const S={economy:{supplies:[{name:'Cannonball',ask:7320,bid:null,stock:18118},{name:'Law rune',ask:900,bid:800,stock:5}],itemValues:{'Rune scimitar':25600}}};
 const priceLine=new Function('S','nf',`${code};return priceLine;`)(S,(n:number)=>n.toLocaleString('en-US'));
 expect(priceLine('cannon')).toBe('Cannonball: ask 7,320 gp · bid none · 18,118 in stock.');
 expect(priceLine('LAW RUNE')).toBe('Law rune: ask 900 gp · bid 800 gp · 5 in stock.');
 expect(priceLine('rune scimitar')).toBe('Rune scimitar: value 25,600 gp · no market offer.');
 expect(priceLine('nothing')).toBe('No price for nothing.');
 expect(priceLine(' ')).toContain('Usage: !price');
 // With the alchemy table: the high alch value on each answer, and an item that only has an alch value.
 const itemAlch={'Cannonball':5,'Rune scimitar':25600,'Rune platebody':65000};
 const alchOf=(item:any)=>{const n=typeof item==='string'?item:item?.name;return itemAlch[n as keyof typeof itemAlch]?Math.max(Math.floor(itemAlch[n as keyof typeof itemAlch]*6/10),1):null;};
 const withHa=new Function('S','nf','alchOf','itemAlch',`${code};return priceLine;`)(S,(n:number)=>n.toLocaleString('en-US'),alchOf,itemAlch);
 expect(withHa('cannon')).toBe('Cannonball: ask 7,320 gp · bid none · 18,118 in stock · high alch 3 gp.');
 expect(withHa('rune scimitar')).toBe('Rune scimitar: value 25,600 gp · high alch 15,360 gp · no market offer.');
 expect(withHa('RUNE PLATEBODY')).toBe('Rune platebody: high alch 39,000 gp · no market offer.');
 expect(withHa('law rune')).toBe('Law rune: ask 900 gp · bid 800 gp · 5 in stock.');
});

test('pickpocket: the followed account\'s chance, the XP a try and the stun, or the level it needs',()=>{
 const code=shell.slice(shell.indexOf("  // Pickpocket (RuneLite's Thieving overlay"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 let lv:any=40;
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>({Man:[1,200,180,240,8,1],Hero:[80,6832.5,6,100,10,4]})}),account:()=>({}),curLevel:()=>lv,nf:(n:number)=>n.toLocaleString('en-GB')};
 const t=new Function(...Object.keys(env),`${code};return thieveText;`)(...Object.values(env));
 // Man at 40: floor(180*59/98) + floor(240*39/98) + 1 = 108 + 95 + 1 = 204 of 256: 80%, 159 XP a try.
 expect(t('Man')).toBe('Pickpocket at Thieving 40: 80% · 159 XP a try · a fail stuns 8 ticks and hits 1');
 expect(t('Hero')).toBe('Pickpocket: Thieving 80 needed (has 40)');
 lv=null;expect(t('Man')).toBe('Pickpocket: Thieving 1 · 200 XP');
 expect(t('Goblin')).toBe('');
});

test('gather chance: the best held axe on a tree, the roll of a rock, or no axe held',()=>{
 const code=shell.slice(shell.indexOf("  // Gather chance (RuneLite's Woodcutting and Mining overlays"),shell.indexOf('  const bestSpotLine=(b,lvl)=>{'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>({'Willow logs':{tool:[['Bronze axe',16,50],['Rune axe',56,175]]},'Iron ore':{roll:[96,350]}})})};
 const t=new Function(...Object.keys(env),`${code};return gatherText;`)(...Object.values(env));
 // Rune axe at 40: floor(56*59/98) + floor(175*39/98) + 1 = 33 + 69 + 1 = 103 of 256: 40%.
 expect(t({equipment:[{name:'Rune axe',count:1}],inventory:[{name:'Bronze axe',count:1}]},'Willow logs',40)).toBe('40% a try with the rune axe');
 // Iron ore at 40: floor(96*59/98) + floor(350*39/98) + 1 = 57 + 139 + 1 = 197 of 256: 77%.
 expect(t({},'Iron ore',40)).toBe('77% a try');
 expect(t({inventory:[]},'Willow logs',40)).toBe('no axe held');
 expect(t({},'Magic logs',75)).toBe('');
 // A boosted or drained level counts: Mining current 40 over a base of 30.
 const withCur=new Function(...Object.keys(env),'curLevel',`${code};return gatherText;`)(...Object.values(env),()=>40);
 expect(withCur({},'Iron ore',30,'Mining')).toBe('77% a try');
});

test('agility label: the fail chance at the current Agility level, none when the roll always passes',()=>{
 const start=shell.indexOf('  // An obstacle that can fail carries [low, high]'),code=shell.slice(start,shell.indexOf('\n',shell.indexOf('% fail',start)));
 let lv:any=52;
 const label=new Function('curLevel',`${code};return agilityLabel;`)(()=>lv);
 // Agility 52 on [200, 250]: floor(200*47/98) + floor(250*51/98) + 1 = 95 + 130 + 1 = 226 of 256: 12% fail.
 expect(label('Swing-on',[200,250],{})).toBe('Swing-on · 12% fail');
 lv=99;expect(label('Swing-on',[200,250],{})).toBe('Swing-on · 2% fail');
 // [65, 355] passes every roll at 72: floor(65*27/98) + floor(355*71/98) + 1 = 17 + 257 + 1 of 256.
 lv=72;expect(label('Walk-across',[65,355],{})).toBe('Walk-across');
 expect(label('Climb',undefined,{})).toBe('Climb');
 lv=null;expect(label('Swing-on',[200,250],{})).toBe('Swing-on');
});

test('runes per essence: the count at the current level and the next step, 1 with no multiplier',()=>{
 const code=shell.slice(shell.indexOf("  // Runes per essence (RuneLite's Runecraft overlay"),shell.indexOf("  // Skill guide (RuneLite's Skill Calculator,"));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const t=new Function('asset','fetch',`${code};return perEssence;`)((n:string)=>n,()=>sync({ok:true,json:()=>({'Air rune':[1,11],'Nature rune':[44,91],'Law rune':[54,0]})}));
 expect(t('Air rune',33)).toBe('4 per essence (5 at 44)');
 expect(t('Air rune',99)).toBe('10 per essence');
 expect(t('Nature rune',60)).toBe('1 per essence (2 at 91)');
 expect(t('Law rune',80)).toBe('1 per essence');
 expect(t('Blood rune',80)).toBe('');
});

test('melee hit chance: the best style from the worn bonuses, and the range over variants',()=>{
 const code=shell.slice(shell.indexOf("  // Melee hit chance (RuneLite's opponent information"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 let bon:any=[0,67,0];
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>({'Moss giant':[[42,30,1,0,0,0,0,0]],'Giant spider':[[2,1,1,-10,-10,-10,-10,-10],[27,21,1,0,0,0,0,0]]})}),account:()=>({}),wornBonuses:()=>bon,curLevel:()=>60};
 const t=new Function(...Object.keys(env),`${code};return meleeHitText;`)(...Object.values(env));
 // Slash 67 at Attack 60: A = 68 x 131 = 8,908; Moss giant D = 39 x 64 = 2,496: 1 - 2,498 / 17,818 = 86%.
 expect(t('Moss giant')).toBe('Melee hit at Attack 60: 86% with slash');
 // Giant spider: D = 10 x 54 = 540 (level 2) or 30 x 64 = 1,920 (level 27): 97% and 89%.
 expect(t('Giant spider')).toBe('Melee hit at Attack 60: 89–97% with slash');
 // A range attack bonus of 50 adds ranged at Ranged 60: A = 68 x 114 = 7,752 against 2,496: 84%. Magic 30 at Magic 60:
 // A = 69 x 94 = 6,486 against the giant's (1 + 9) x 64 = 640: 95%.
 bon=[0,67,0,30,50];
 expect(t('Moss giant')).toBe('Melee hit at Attack 60: 86% with slash · ranged 84% · magic 95%');
 bon=null;expect(t('Moss giant')).toBe('');
 expect(t('Banker')).toBe('');
});

test('NPC hits: its max hit and its chance through the account\'s Defence and worn defence of its damage type',()=>{
 const code=shell.slice(shell.indexOf("  // Melee hit chance (RuneLite's opponent information"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const bon=[0,0,0,0,0,30,35,40,0,0,0,0,0];
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>({'Moss giant':[[42,30,1,0,0,0,0,0,30,30,33,31,2]],'Archer':[[30,20,1,0,0,0,0,0,25,25,0,0,-1]],'Old row':[[5,3,1,0,0,0,0,0]]})}),account:()=>({}),wornBonuses:()=>bon,curLevel:()=>60};
 const t=new Function(...Object.keys(env),`${code};return npcHitsText;`)(...Object.values(env));
 // Crush 40 at Defence 60: D = 68 x 104 = 7,072; A = 39 x 97 = 3,783: 3,783 / 14,146 = 27%. Max floor((39 x 95 + 320) / 640) = 6.
 expect(t('Moss giant')).toBe('It hits up to 6 · lands 27% on your Defence 60');
 expect(t('Archer')).toBe('');
 expect(t('Old row')).toBe('');
});

test('kill XP: one style and Hitpoints from the hitpoints and the multiplier, and the kills to the next Hitpoints level',()=>{
 const code=shell.slice(shell.indexOf("  // Melee hit chance (RuneLite's opponent information"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const row=(hp:number,m:number)=>[42,30,1,0,0,0,0,0,30,30,33,31,2,hp,m];
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>({'Moss giant':[row(60,1000)],'Zombie':[row(22,1000),row(30,1000),row(120,25)],'Swarm':[row(10,25)]})}),
  account:()=>({skills:[{name:'Hitpoints',level:50,xp:X.xpForLevel(50)}]}),wornBonuses:()=>null,curLevel:()=>50,nf:(n:number)=>n.toLocaleString('en-GB'),window:{atlasXp:X}};
 const t=new Function(...Object.keys(env),`${code};return killXpText;`)(...Object.values(env));
 const left=X.xpForLevel(51)-X.xpForLevel(50);
 // Moss giant: 60 x 100 = 6,000 in one style, 60 x 33.25 = 1,995 Hitpoints.
 const k=Math.ceil(left/1995);
 expect(t('Moss giant')).toBe('A kill: 6,000 XP in one style + about 1,995 Hitpoints · '+k.toLocaleString('en-GB')+(k===1?' kill':' kills')+' to Hitpoints 51');
 // The event Zombie (multiplier 25) is left out beside the normal ones.
 expect(t('Zombie')).toContain('A kill: 2,200–3,000 XP in one style + about 732–998 Hitpoints');
 // A name with only event variants keeps them: 10 x 100 x 25 / 1000 = 25.
 expect(t('Swarm')).toContain('A kill: 25 XP in one style');
 // A row with the respawn rate: 60 ticks x 0.6 = 36 s.
 const t2=new Function(...Object.keys(env),`${code};return killXpText;`)(...Object.values({...env,fetch:()=>sync({ok:true,json:()=>({'Giant spider':[[27,21,1,0,0,0,0,0,20,24,0,0,0,30,1000,60]]})})}));
 expect(t2('Giant spider')).toContain('A kill: 3,000 XP in one style + about 998 Hitpoints · respawns in 36 s');
 // A 400 ms server: 60 ticks are 24 s.
 const t3=new Function(...Object.keys(env),'S',`${code};return killXpText;`)(...Object.values({...env,fetch:()=>sync({ok:true,json:()=>({'Giant spider':[[27,21,1,0,0,0,0,0,20,24,0,0,0,30,1000,60]]})})}),{world:{tickMs:400}});
 expect(t3('Giant spider')).toContain('respawns in 24 s');
});

test('loot of a kill: expected count times the item value, the top items, and the unpriced count',()=>{
 const code=shell.slice(shell.indexOf("  // Loot of a kill (RuneLite's loot tracker"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const values:Record<string,number>={'Coins':1,'Big bones':300,'Earth rune':4};
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>({'Moss giant':[['Coins',19.6],['Big bones',1],['Earth rune',0.6328],['Herb',0.01]]})}),price:(n:string)=>values[n]!=null?{value:values[n]}:null,nf:(n:number)=>n.toLocaleString('en-GB')};
 const t=new Function(...Object.keys(env),`${code};return lootText;`)(...Object.values(env));
 // 19.6 + 300 + 2.53 = 322; the Herb has no price.
 expect(t('Moss giant')).toBe('Loot about 322 gp a kill (Big bones, Coins, Earth rune) · 1 unpriced');
 expect(t('Nobody')).toBe('');
});

test('kills an hour: hit chance x max hit / 2 a swing, the weapon speed, the hitpoints, then XP and gold an hour',()=>{
 const code=shell.slice(shell.indexOf("  // Melee hit chance (RuneLite's opponent information"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const data:any={'npc-defence.json':{'Moss giant':[[42,30,1,0,0,0,0,0,30,30,33,31,2,60,1000,60]]},'npc-loot.json':{'Moss giant':[['Coins',20]]},'weapon-speed.json':{'Rune longsword':5,'Bronze dart':4,'Rune dagger':4,'Staff of fire':4}};
 const bon=[0,67,0,0,0,0,0,0,0,0,66,0,0];
 const env:any={equipmentValue,asset:(n:string)=>n,fetch:(n:string)=>sync({ok:true,json:()=>data[n]??{}}),account:()=>({equipment:[{name:'Rune longsword',slot:3}]}),wornBonuses:()=>bon,curLevel:()=>60,
  maxHit:(l:number,b:number,st:number)=>Math.floor(((l+8+st)*(b+64)+320)/640),price:(n:string)=>n==='Coins'?{value:1}:null,nf:(n:number)=>n.toLocaleString('en-GB'),S:{world:{tickMs:600}},window:{}};
 const t=new Function(...Object.keys(env),`${code};return hourText;`)(...Object.values(env));
 // Max floor((68 x 130 + 320) / 640) = 14; slash hit 86% (A = 68 x 131 = 8,908 against 2,496): 0.86 x 7 = 6.02 a swing;
 // 60 / 6.02 = 9.97 swings x 5 ticks x 0.6 s = 29.9 s, plus 2 ticks (1.2 s) for the death and the next target: 31.1 s a
 // kill, 116 kills an hour, 116 x 6,000 = 694k XP, 116 x 20 gp.
 const out=t('Moss giant');
 expect(out).toMatch(/^About 116 kills an hour \(max hit 14, speed 5\) · 69\d,\d{3} XP\/h in one style · 2,3\d\d gp\/h$/);
 expect(new Function(...Object.keys(env),`${code};return hourText;`)(...Object.values({...env,wornBonuses:()=>null}))('Moss giant')).toBe('');
 // Two variants: a weak one with few hitpoints (many kills, little XP) and a strong one (few kills, much XP). XP/h is
 // each variant's own product, so the range is narrow, not the product of the two extremes.
 data['npc-defence.json']={'Goblin':[[2,1,1,0,0,0,0,0,1,1,0,0,2,5,1000,60],[13,10,1,0,0,0,0,0,10,10,0,0,2,16,1000,60]]};
 const g=new Function(...Object.keys(env),`${code};return hourText;`)(...Object.values(env))('Goblin');
 const xp=(g.match(/· ([\d,]+)–([\d,]+) XP\/h/)||[]).slice(1).map((x:string)=>Number(x.replace(/,/g,'')));
 // The 5 hitpoint variant loses most of a 14 hit to overkill, so its XP is lower; the range stays far from the product
 // of the two extremes (about 10x).
 expect(xp.length).toBe(2);expect(xp[1]/xp[0]).toBeLessThan(2);
 // A ranged weapon (range attack bonus above 0) rolls ranged, not melee: with Ranged 60, range attack 0 and ranged
 // strength 0 the max is floor((68 x 64 + 320) / 640) = 7; the roll 68 x 64 = 4,352 meets Moss giant's 39 x 64 = 2,496:
 // 71%, 2.5 a swing, 24 swings x 4 ticks x 0.6 s = 57.7 s plus 1.2 s a kill: 61 kills an hour.
 data['npc-defence.json']={'Moss giant':[[42,30,1,0,0,0,0,0,30,30,33,31,2,60,1000,60]]};
 const ranged=new Function(...Object.keys(env),'itemBonusData',`${code};return hourText;`)(...Object.values({...env,account:()=>({equipment:[{name:'Bronze dart',slot:3}]})}),{'Bronze dart':[0,0,0,0,1,0,0,0,0,0,0,1,0]});
 expect(ranged('Moss giant')).toMatch(/^About 61 kills an hour \(ranged, max hit 7, speed 4\) · /);
 // A staff with a castable spell casts it: Fire Bolt max 12 at Magic 60 with magic attack 10: the roll 69 x 74 = 5,106
 // meets Moss giant's (1 + 9) x 64 = 640: 94%, 5.6 a cast, 10.7 casts x 5 ticks x 0.6 s = 32 s plus 1.2 s: 108 kills an hour.
 const mage=new Function(...Object.keys(env),'itemBonusData','bestSpell',`${code};return hourText;`)(...Object.values({...env,account:()=>({equipment:[{name:'Staff of fire',slot:3}]}),wornBonuses:()=>[0,0,0,10,0,0,0,0,0,0,0,0,0]}),{'Staff of fire':[0,0,0,10,0,0,0,0,0,0,0,0,0]},()=>({name:'Fire Bolt',max:12,casts:50}));
 expect(mage('Moss giant')).toMatch(/^About 10\d kills an hour \(magic, Fire Bolt, max hit 12, speed 5\) · /);
 const mageXp=new Function(...Object.keys(env),'itemBonusData','bestSpell',`${code};return hourText;`)(...Object.values({...env,account:()=>({equipment:[{name:'Staff of fire',slot:3}]}),wornBonuses:()=>[0,0,0,10,0,0,0,0,0,0,0,0,0]}),{'Staff of fire':[0,0,0,10,0,0,0,0,0,0,0,0,0]},()=>({name:'Fire Bolt',max:12,casts:50,xp:22.5}));
 // 720 casts x 22.5 = 16,200 cast XP plus kills x 60 x 50 damage XP, in Magic.
 const mx=Number((mageXp('Moss giant').match(/· ([\d,]+) XP\/h in Magic/)||[])[1]?.replace(/,/g,''));
 expect(mx).toBeGreaterThan(16200+100*3000);expect(mx).toBeLessThan(16200+115*3000);
 // One spawn with a 700-tick respawn: the fight (33 s) and then the respawn (420 s), 453 s a kill, 7.9 kills an hour.
 // The cast XP is that of those kills' casts (7.9 x 10.7 x 22.5 = 1,910), not of a full hour of casting (16,200):
 // about 1,910 + 7.9 x 3,000 = 25,700.
 data['npc-defence.json']={'Moss giant':[[42,30,1,0,0,0,0,0,30,30,33,31,2,60,1000,700]]};
 const slow=new Function(...Object.keys(env),'itemBonusData','bestSpell','npcSpawns',`${code};return hourText;`)(...Object.values({...env,account:()=>({equipment:[{name:'Staff of fire',slot:3}]}),wornBonuses:()=>[0,0,0,10,0,0,0,0,0,0,0,0,0]}),{'Staff of fire':[0,0,0,10,0,0,0,0,0,0,0,0,0]},()=>({name:'Fire Bolt',max:12,casts:50,xp:22.5}),[['Moss giant',42,42,[3000,3000,0]]]);
 const sx=Number((slow('Moss giant').match(/· ([\d,]+) XP\/h in Magic/)||[])[1]?.replace(/,/g,''));
 expect(slow('Moss giant')).toMatch(/^About 8 kills an hour/);expect(sx).toBeGreaterThan(24500);expect(sx).toBeLessThan(27000);
 // A dagger has magic attack +1 too, but it is no staff: it stays melee with runes in the pack.
 const dagger=new Function(...Object.keys(env),'itemBonusData','bestSpell',`${code};return hourText;`)(...Object.values({...env,account:()=>({equipment:[{name:'Rune dagger',slot:3}]})}),{'Rune dagger':[25,12,-4,1,0,0,0,0,1,0,24,0,0]},()=>({name:'Wind Strike',max:2,casts:50,xp:137.5}));
 expect(dagger('Moss giant')).not.toContain('magic,');expect(dagger('Moss giant')).toMatch(/^About \d+ kills an hour \(max hit/);
 // A staff with no castable spell falls back to melee.
 const noSpell=new Function(...Object.keys(env),'itemBonusData','bestSpell',`${code};return hourText;`)(...Object.values({...env,account:()=>({equipment:[{name:'Staff of fire',slot:3}]})}),{'Staff of fire':[0,0,0,10,0,0,0,0,0,0,0,0,0]},()=>null);
 expect(noSpell('Moss giant')).not.toContain('magic,');
});

test('combat training: the NPCs with the most XP an hour that spawn, leaving out the ones that hit too hard',()=>{
 const code=shell.slice(shell.indexOf("  // Melee hit chance (RuneLite's opponent information"),shell.indexOf('  function finderList(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const row=(hp:number,str:number,sb:number)=>[10,1,1,0,0,0,0,0,1,str,0,sb,2,hp,1000,60];
 const cow=row(8,1,0);cow[1]=20;
 const data:any={'npc-defence.json':{'Cow':[cow],'Moss giant':[row(60,30,31)],'Ogre':[row(60,60,80)],'Ghost town':[row(30,1,0)],'Wild giant':[row(60,30,31)]},'npc-loot.json':{},'weapon-speed.json':{}};
 const now=1_000_000,account:any={equipment:[],inWorld:true,at:now,hpAt:now,hp:{now:40,max:40}};
 const env:any={asset:(n:string)=>n,fetch:(n:string)=>sync({ok:true,json:()=>data[n]??{}}),account:()=>account,Date:{now:()=>now},wornBonuses:()=>[0,50,0,0,0,0,0,0,0,0,50,0,0],curLevel:()=>40,
  maxHit:(l:number,b:number,st:number)=>Math.floor(((l+8+st)*(b+64)+320)/640),price:()=>null,nf:(n:number)=>n.toLocaleString('en-GB'),S:{world:{tickMs:600}},window:{},E:(x:string)=>x,
  wildLevel:(p:any)=>p.x>=2944&&p.x<=3391&&p.z>=3520&&p.z<=6399?Math.floor((p.z-3520)/8)+1:0,
  npcSpawns:[['Cow',0,0,[3253,3270,0]],['Moss giant',0,0,[3100,3927,0,2550,3405,0]],['Ogre',0,0,[2500,3000,0]],['Wild giant',0,0,[3100,3927,0]]]};
 const t=new Function(...Object.keys(env),`${healthSource}${code};return {trainRows,trainBox,hourRates};`)(...Object.values(env));
 // The training rate counts only Moss giant's safe spawn: one spawn, so the respawn wait counts in full.
 expect(t.hourRates('Moss giant',true).lo).toBeLessThan(t.hourRates('Moss giant').lo);
 const rows=t.trainRows();
 // Ogre max floor((69 x 144 + 320) / 640) = 16: 48 is over 40 Hitpoints, left out. Ghost town does not spawn. Wild giant
 // spawns only in the Wilderness, left out. Moss giant has one spawn outside it, kept. The Cow
 // (8 hitpoints, defence 20) wastes most of each hit and is harder to hit, so the Moss giant ranks first.
 expect(rows.map((r:any)=>r.name)).toEqual(['Moss giant','Cow']);
 expect(rows[0].xp).toBeGreaterThan(rows[1].xp);
 expect(t.trainBox()).toContain('data-finder-pick="Moss giant" data-finder-safe');
 account.hpAt=now-10_001;account.live={seen:now};expect(t.trainRows()).toEqual([]);
 account.hpAt=null;expect(t.trainRows()).toEqual([]);
 delete account.hpAt;delete account.hp;account.skills=[{name:'Hitpoints',level:40}];expect(t.trainRows()).toEqual([]);
});

test('a safe pick (a Combat training row) keeps only the spawns outside the Wilderness',()=>{
 const code=shell.slice(shell.indexOf('  let finderSafe=false;'),shell.indexOf('  const finderRow=')).concat(shell.slice(shell.indexOf('  const finderRow='),shell.indexOf('\n',shell.indexOf('    const pts=[];'))));
 const wildLevel=(p:any)=>p.x>=2944&&p.x<=3391&&p.z>=3520&&p.z<=6399?1:0;
 const f=new Function('npcSpawns','finderPick','wildLevel',`${code};return (s:boolean)=>{finderSafe=s;return finderRow();};`.replace('(s:boolean)','(s)'))([['Moss giant',42,42,[3100,3927,0,2550,3405,0]]],'Moss giant',wildLevel);
 expect(f(false)[3]).toEqual([3100,3927,0,2550,3405,0]);
 expect(f(true)[3]).toEqual([2550,3405,0]);
});

test('NPC aggression timer: two 21 x 21 areas, 1,000 ticks, the hunters that spawn near and would attack',()=>{
 const code=shell.slice(shell.indexOf("  // NPC aggression timer (RuneLite's"),shell.indexOf('  function infoboxes(){'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 // npc-hunt.json rows: [name, kind, vislevel, tiles]. Worker has a never-stopping variant far away and a kind-1 one near.
 const hunt=[['Moss giant',1,42,[3170,9900,0]],['Dark wizard',1,7,[3175,9905,1]],['Worker',1,10,[3168,9898,0]],['Worker',3,10,[3300,9900,0]]];
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>hunt}),wildLevel:()=>0,S:{world:{tickMs:400}}};
 const t=new Function(...Object.keys(env),`${code};return {aggroTrack,aggroText,aggroHunters};`)(...Object.values(env));
 const b:any={name:'A',inWorld:true,combat:60,pos:{x:3170,z:9900,level:0}};
 // Combat 20: Moss giant (up to 84) and the near Worker (up to 20) hunt it, with a timer, not the far Worker's never.
 expect(t.aggroHunters({...b,combat:20})).toEqual([{name:'Moss giant',never:false},{name:'Worker',never:false}]);
 // Combat 60: Moss giant only. Dark wizard is on another plane.
 expect(t.aggroHunters(b).map((h:any)=>h.name)).toEqual(['Moss giant']);
 // 1,000 ticks x 400 ms = 400 s. The first read gives the most time left.
 expect(t.aggroText(b,0)).toMatchObject({text:'6:40',red:true});
 expect(t.aggroText(b,0).title).toContain('at most 6:40');
 // 10 tiles east is still in the first area: the count goes on. 100 s later, 5:00 left.
 b.pos.x=3180;expect(t.aggroText(b,100e3).text).toBe('5:00');
 // One more tile east leaves the area: a new count, no longer "at most".
 b.pos.x=3181;const a=t.aggroText(b,150e3);expect(a.text).toBe('6:40');expect(a.title).not.toContain('at most');
 // Back west into the old area (kept as the second area): the count goes on.
 b.pos.x=3165;expect(t.aggroText(b,200e3).text).toBe('5:50');
 expect(t.aggroText(b,550e3)).toMatchObject({text:'safe',red:false});
 // A logout drops the record: back at the same tile much later, a new "at most" count, not "safe".
 t.aggroTrack({...b,inWorld:false},600e3);const back=t.aggroText(b,5000e3);expect(back.text).toBe('6:40');expect(back.title).toContain('at most');
 // A teleport is measured from the last seen tile: 3170 -> 3181 (new area) -> 3165 (old area) -> 3206 (41 tiles from
 // 3165) makes both areas new, so a return to 3181 starts the count again.
 const c:any={name:'C',inWorld:true,combat:20,pos:{x:3170,z:9900,level:0}};
 for(const [x,at] of [[3170,0],[3181,10e3],[3165,20e3],[3206,30e3]] as const){c.pos.x=x;t.aggroTrack(c,at);}
 c.pos.x=3181;expect(t.aggroText(c,40e3).text).toBe('6:40');
 // A replayed snapshot: the last read (at) is 0, so the clock stops at 10 s, however late the page draws.
 const d:any={name:'D',inWorld:true,combat:20,at:1,pos:{x:3170,z:9900,level:0}};t.aggroTrack(d,1);
 expect(t.aggroText(d,900e3).text).toBe('6:30');
 // An old snapshot (read at 1 ms), then the live roster at 600 s: the unseen gap starts a new "at most" count.
 d.live={seen:600e3};const r1=t.aggroText(d,600e3);expect(r1.text).toBe('6:40');expect(r1.title).toContain('at most');
 // The roster keeps seeing it every 2 s: the clock runs, and after 400 s the account is safe.
 for(let s=602e3;s<=1000e3;s+=2e3){d.live={seen:s};t.aggroTrack(d,s);}
 expect(t.aggroText(d,1000e3)).toMatchObject({text:'safe'});
 // The live tile goes with the live sight: the status file keeps b.pos at 3170, the roster sees 3182 (out of both
 // areas, still 12 tiles from the Moss giant): a new count, not "safe".
 d.live={seen:1002e3,x:3182,z:9900,level:0};expect(t.aggroText(d,1002e3).text).toBe('6:40');
 // An offline practice row of the same name keeps its own key: the live record stays.
 t.aggroTrack({name:'C',practice:true,inWorld:false},1003e3);expect(t.aggroText(c,1004e3).title).not.toContain('at most');
 // Combat 85 is too strong for the Moss giant outside the Wilderness.
 expect(t.aggroText({...b,name:'B',combat:85},0)).toBeNull();
});

test('regeneration meter: the heal and restore timers, their phase from a 1-point step, at most until seen',()=>{
 const code=shell.slice(shell.indexOf("  // Regeneration meter (RuneLite's"),shell.indexOf('  function infoboxes(){'));
 const t=new Function('S','trackKey',`${healthSource}${code};return {regenTrack,regenHpText,regenStatText};`)({world:{tickMs:400}},(b:any)=>(b?.practice?'practice:':'')+b?.name);
 const start=1_000_000,read=(b:any,at:number)=>{b.at=b.hpAt=start+at;return t.regenTrack(b,start+at);},text=(b:any,at:number)=>t.regenHpText(b,start+at);
 const b:any={name:'A',inWorld:true,hp:{now:20,max:30},skills:[]};read(b,0);
 // 10 missing x 100 ticks x 400 ms = 400 s; the phase is not seen yet.
 expect(text(b,0)).toBe(' · full in at most 6:40');
 // Hitpoints 20 -> 21 at 10 s sets the phase; another read at 20 s keeps the observation current at 25 s.
 b.hp.now=21;read(b,10e3);read(b,20e3);expect(text(b,25e3)).toBe(' · next heal in 0:25 · full in 5:45');
 // +1 with a changed pack (a hit and a cake bite) is no timer tick: the phase stays.
 const e:any={...b,name:'E',hp:{now:20,max:30},inventory:[{name:'Cake',count:1}]};read(e,0);
 e.hp={now:21,max:30};e.inventory=[{name:'2/3 cake',count:1}];read(e,10e3);expect(text(e,10e3)).toBe(' · full in at most 6:00');
 // +1 while coins come in (loot only adds) is a timer tick.
 e.inventory=[{name:'2/3 cake',count:1},{name:'Coins',count:50}];e.hp={now:22,max:30};read(e,20e3);expect(text(e,20e3)).toBe(' · next heal in 0:40 · full in 5:20');
 // A heal of 5 (food) is no timer tick: the phase stays. 4 missing: 20 s, then 3 more x 40 s.
 b.hp.now=26;read(b,30e3);expect(text(b,30e3)).toBe(' · next heal in 0:20 · full in 2:20');
 // Attack 50 / 60: at most 400 s; 51 at 12 s sets the phase: at 12 s, 40 s to the next and 8 more.
 const a:any={name:'Stats',inWorld:true,hp:{now:20,max:30},skills:[{name:'Attack',currentLevel:50,level:60}]};read(a,0);
 expect(t.regenStatText(a,a.skills[0],start)).toBe(' · back to 60 in at most 6:40');
 a.skills[0].currentLevel=51;read(a,12e3);expect(t.regenStatText(a,a.skills[0],start+12e3)).toBe(' · back to 60 in 6:00');
 // Rapid Heal: heals at 0 s and 20 s (50 ticks) set a 50-tick period: at 20 s the next heal is 20 s away, then 17 x 20 s.
 const f:any={name:'F',inWorld:true,hp:{now:10,max:30},skills:[]};read(f,-5e3);
 f.hp={now:11,max:30};read(f,0);f.hp={now:12,max:30};read(f,20e3);
 expect(text(f,20e3)).toBe(' · next heal in 0:20 · full in 6:00');
 // A drained and a boosted stat use two timers: a rise of the drained one does not set the boosted one's phase.
 const g:any={name:'G',inWorld:true,hp:{now:30,max:30},skills:[{name:'Attack',currentLevel:50,level:60},{name:'Strength',currentLevel:70,level:60}]};read(g,0);
 g.skills[0].currentLevel=51;read(g,10e3);
 expect(t.regenStatText(g,g.skills[0],start+10e3)).toBe(' · back to 60 in 6:00');expect(t.regenStatText(g,g.skills[1],start+10e3)).toBe(' · back to 60 in at most 6:40');
 // An offline practice row of the same name does not delete the live record.
 t.regenTrack({...b,practice:true,inWorld:false},start+30e3);expect(text(b,30e3)).not.toBe('');
 // A current roster sight cannot keep a historical health prediction alive.
 const h:any={name:'H',inWorld:true,live:{seen:start+200e3},hp:{now:20,max:30},skills:[]};read(h,1);
 h.hp={now:21,max:30};read(h,2e3);expect(text(h,200e3)).toBe('');expect(t.regenTrack(h,start+200e3)).toBeNull();
 // Redrawing the same dated sample, even with an inconsistent value, cannot manufacture a timer phase.
 const same:any={name:'Same',inWorld:true,hp:{now:20,max:30},skills:[]};read(same,0);same.hp.now=21;
 t.regenTrack(same,start+1000);expect(text(same,1000)).toBe(' · full in at most 6:00');
 read(same,2000);expect(text(same,2000)).toBe(' · next heal in 0:40 · full in 6:00');
 // Logged out: the record goes.
 t.regenTrack({...b,inWorld:false},start+40e3);expect(text(b,40e3)).toBe('');
});

test('prayer time left: the server drain counter, the resistance from the prayer bonus',()=>{
 const code=shell.slice(shell.indexOf("  // Prayer time left (RuneLite's"),shell.indexOf('  function infoboxes(){'));
 const bon=(p:number)=>[0,0,0,0,0,0,0,0,0,0,0,0,p];
 const t=new Function('S','wornBonuses',`${code};return {prayerLasts,prayerText};`)({world:{tickMs:400}},(b:any)=>b.bon);
 // Bonus 0: resistance 60, a protect prayer (12) adds 60 each 5 ticks: one point each 5 ticks; 43 points = 215 ticks.
 expect(t.prayerLasts(43,0,12)).toBe(215);
 // Bonus +5: resistance 70; 60 a cycle: a point most cycles, 43 points in 51 cycles = 255 ticks.
 expect(t.prayerLasts(43,5,12)).toBe(255);
 // 36 a tick x 5 = 180 a cycle at resistance 60: 3 points a cycle; 43 points in 15 cycles = 75 ticks.
 expect(t.prayerLasts(43,0,36)).toBe(75);
 const b:any={skills:[{name:'Prayer',currentLevel:43,level:43}],bon:bon(5)};
 // 255 x 400 ms = 102 s = 1:42. The set of 36: 180 a cycle at 70, 43 points in 17 cycles = 85 ticks = 34 s.
 expect(t.prayerText(b)).toBe(' · lasts (prayer bonus +5): a protect prayer 1:42 · with Ultimate Strength and Incredible Reflexes 0:34');
 // Prayer 36: no protect prayer yet (Protect from Magic is 37), no text.
 expect(t.prayerText({...b,skills:[{name:'Prayer',currentLevel:36,level:36}]})).toBe('');
 // Unseen gear: no bonus, no text.
 expect(t.prayerText({...b,bon:null})).toBe('');
});

test('banked XP line: every skill the bank holds XP for, the most first, with the levels gained',()=>{
 const code=shell.slice(shell.indexOf("  // Banked XP line (RuneLite's Banked Experience panel)"),shell.indexOf("  // Death recap (RuneLite's Death Indicator"));
 const banked:any={Prayer:{xp:4725,level:20},Firemaking:{xp:4000,level:22},Cooking:null};
 const b:any={bank:[{name:'Bones',count:1}],skills:[{name:'Prayer',level:1},{name:'Firemaking',level:22}]};
 const line=new Function('skills','bankedXp','nf','E',`${code};return bankedLine;`)(['Prayer','Firemaking','Cooking'],(_b:any,n:string)=>banked[n],(n:number)=>n.toLocaleString('en-GB'),(x:string)=>x);
 const html=line(b);
 expect(html).toContain('Banked XP: 8,725 <small>Prayer +4,725 (+19 levels) · Firemaking +4,000</small>');
 expect(html).toContain('title="Banked XP: Prayer +4,725 (+19 levels), Firemaking +4,000. The bank as last observed."');
 expect(line({skills:b.skills})).toBe('');
});

test('GE sort: the flip margin after the 5% tax, and the high alch profit after a nature rune',()=>{
 const code=shell.slice(shell.indexOf('  // GE sort (RuneLite'),shell.indexOf("  function gePanel(){"));
 const S:any={economy:{supplies:[{name:'Nature rune',ask:260,bid:240}]}};
 const alchOf=(item:any)=>({'Rune platebody':39000} as any)[typeof item==='string'?item:item?.name]??null;
 const geProfit=new Function('S','alchOf','price',`${code};return geProfit;`)(S,alchOf,()=>null);
 // Sell at 1,999: 99 tax, 1,900 net; buy at 1,501: 399 a flip.
 expect(geProfit({ask:2000,bid:1500,vwap:2500},'flip')).toBe(399);
 // A thin market: the sale is capped at the 7-day average (1,800: 90 tax), and no average gives no flip.
 expect(geProfit({ask:9000,bid:1500,vwap:1800},'flip')).toBe(209);
 expect(geProfit({ask:2000,bid:1500},'flip')).toBe(null);
 expect(geProfit({ask:2000,bid:null,vwap:2000},'flip')).toBe(null);
 // 39,000 - 37,000 - 260 = 1,740 a cast; no alch value or no ask gives none.
 expect(geProfit({name:'Rune platebody',ask:37000},'alch')).toBe(1740);
 expect(geProfit({name:'Cabbage',ask:5},'alch')).toBe(null);
 expect(geProfit({name:'Rune platebody',ask:null},'alch')).toBe(null);
 expect(geProfit({ask:2000,bid:1500},'stock')).toBe(null);
});

test('banked XP: bank items that are the one input of an action, at the best action the level allows',()=>{
 const code=shell.slice(shell.indexOf("  // Banked XP (RuneLite's Banked Experience)"),shell.indexOf('  // Best training spot (Skill Calculator):'));
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const t=new Function('window',`let skillActions=null;${code};return {bankedXp,set:a=>{skillActions=a;}};`)({atlasXp:X});
 t.set({prayer:[['Bones',1,112.5,['Bones'],[],[526]],['Dragon bones',1,1800,['Dragon bones'],[],[536]]],
  fletching:[['Shortbow',5,125,['Shortbow'],['Shortbow'],[841]],['Bronze arrow',1,32.5,['Bronze arrowtips'],['Bronze arrow'],[39]]],
  cooking:[['Shrimps',1,75,['Raw shrimps'],['Shrimps'],[317]],['Shark',80,5250,['Raw shark'],['Shark'],[383]]],
  crafting:[['Dragonhide body',63,4650,['Dragon leather','Dragon leather','Dragon leather'],['Dragonhide body'],[1745,1745,1745]],['Dragon vambraces',57,1550,['Dragon leather'],['Dragon vambraces'],[1745]],
   ['Black body',84,6450,['Dragon leather','Dragon leather','Dragon leather'],['Black body'],[2509,2509,2509]],['Black vambraces',79,2150,['Dragon leather'],['Black vambraces'],[2509]]]});
 const b:any={skills:[{name:'Prayer',level:1,xp:0},{name:'Fletching',level:10,xp:X.xpForLevel(10)},{name:'Cooking',level:1,xp:0}],
  bank:[{id:526,name:'Bones',count:10},{id:536,name:'Dragon bones',count:2},{id:841,name:'Shortbow',count:5},{id:383,name:'Raw shark',count:100},{id:317,name:'Raw shrimps',count:4}]};
 const p=t.bankedXp(b,'Prayer');
 expect(p).toEqual({xp:4725,items:12,level:X.levelForXp(4725)});
 // A bow named as its own input is not banked XP; a raw shark at Cooking 1 is above the level.
 expect(t.bankedXp(b,'Fletching')).toBe(null);
 expect(t.bankedXp(b,'Cooking')).toEqual({xp:300,items:4,level:X.levelForXp(300)});
 expect(t.bankedXp({skills:b.skills},'Prayer')).toBe(null);
 // Fishing bait is no banked XP.
 t.set({fishing:[['Raw salmon',30,1750,['Feather'],['Raw salmon'],[314]]]});
 expect(t.bankedXp({skills:[{name:'Fishing',level:40,xp:X.xpForLevel(40)}],bank:[{id:314,name:'Feather',count:500}]},'Fishing')).toBe(null);
 t.set({prayer:[['Bones',1,112.5,['Bones'],[],[526]],['Dragon bones',1,1800,['Dragon bones'],[],[536]]],
  fletching:[['Shortbow',5,125,['Shortbow'],['Shortbow'],[841]],['Bronze arrow',1,32.5,['Bronze arrowtips'],['Bronze arrow'],[39]]],
  cooking:[['Shrimps',1,75,['Raw shrimps'],['Shrimps'],[317]],['Shark',80,5250,['Raw shark'],['Shark'],[383]]],
  crafting:[['Dragonhide body',63,4650,['Dragon leather','Dragon leather','Dragon leather'],['Dragonhide body'],[1745,1745,1745]],['Dragon vambraces',57,1550,['Dragon leather'],['Dragon vambraces'],[1745]],
   ['Black body',84,6450,['Dragon leather','Dragon leather','Dragon leather'],['Black body'],[2509,2509,2509]],['Black vambraces',79,2150,['Dragon leather'],['Black vambraces'],[2509]]]});
 // Dragon leather: matched by id, at the most XP per leather the level allows, in whole actions. At Crafting 84 green
 // leather: 7 make 2 bodies (4,650 for 3, 1,550 a leather) and leave 1, as vambraces give 1,550 a leather too;
 // black leather: 4 make 1 body (6,450) and leave 1. At Crafting 70 black leather counts nothing.
 const c:any={skills:[{name:'Crafting',level:84,xp:X.xpForLevel(84)}],bank:[{id:1745,name:'Dragon leather',count:7},{id:2509,name:'Dragon leather',count:4}]};
 expect(t.bankedXp(c,'Crafting')).toEqual({xp:2*4650+6450,items:9,level:X.levelForXp(X.xpForLevel(84)+2*4650+6450)});
 c.skills[0]={name:'Crafting',level:70,xp:X.xpForLevel(70)};c.bank=[{id:2509,name:'Dragon leather',count:4}];
 expect(t.bankedXp(c,'Crafting')).toBe(null);
});

test('quest requirements: met, missing with the level held, unknown, and the Ready test',()=>{
 const code=questStateSource+shell.slice(shell.indexOf("  // Quest requirements (RuneLite's Quest Helper)"),shell.indexOf('  // The third list is XP that is one of several outcomes'));
 const data={"Hero's Quest":{s:[['Mining',52,1],['Cooking',53,0]],qp:[55,1],q:[['Lost City',1],['Dragon Slayer',0]]},'Lost City':{s:[['Woodcutting',36,1]],q:[]}};
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>data}),E:(x:string)=>x};
 const t=new Function(...Object.keys(env),`${code};return {questReqs,questReady,reqHtml};`)(...Object.values(env));
 const b:any={skills:[{name:'Mining',level:60},{name:'Cooking',level:40},{name:'Woodcutting',level:36}],ranks:[{board:'Quest Points',level:60}],
  quests:[{name:'Lost City',state:'complete'},{name:"Hero's Quest",state:'not started'}]};
 expect(t.questReqs(b,"Hero's Quest").map((x:any)=>[x.text,x.ok])).toEqual([['52 Mining',true],['53 Cooking',false],['55 quest points',true],['Lost City',true],['Dragon Slayer',null]]);
 expect(t.reqHtml(b,"Hero's Quest")).toContain('<span class="req-miss req-soft" title="only the wiki lists this · has 40">53 Cooking (40)</span>');
 expect(t.questReady(b,b.quests[1])).toBe(false);
 // Done quests are never ready; a quest with no listed requirement is ready.
 expect(t.questReady(b,b.quests[0])).toBe(false);
 expect(t.questReady(b,{name:"Cook's Assistant",state:'not started'})).toBe(true);
 b.skills[1].level=53;b.quests.push({name:'Dragon Slayer',state:'complete'});
 expect(t.questReady(b,b.quests[1])).toBe(true);
 expect(t.reqHtml(b,'Nothing')).toBe('');
 // Before the data loads (or when it fails), no quest is ready.
 const pending=new Function(...Object.keys(env),`${code};return questReady;`)(...Object.values({...env,fetch:()=>({then:()=>({then:()=>{}})})}));
 expect(pending(b,{name:"Cook's Assistant",state:'not started'})).toBe(false);
 expect(shell).toContain(".filter(([id])=>id!=='ready'||(typeof questReqData!=='undefined'&&questReqData))");
 // Items: held across the pack, worn gear and the bank.
 data['Lost City']={s:[],q:[],i:[['Knife',1,1],['Plank',3,0]]} as any;
 const t2=new Function(...Object.keys(env),`${code};return {questItems,itemHtml};`)(...Object.values(env));
 const c:any={inventory:[{name:'Plank',count:1}],equipment:[],bank:[{name:'Knife',count:1},{name:'Plank',count:1}],bankAt:1};
 expect(t2.questItems(c,'Lost City').map((x:any)=>[x.text,x.ok,x.have])).toEqual([['Knife',true,1],['3 Plank',false,2]]);
 expect(t2.itemHtml(c,'Lost City')).toContain('<span class="req-miss req-soft" title="only the wiki lists this · holds 2">3 Plank (2)</span>');
});

test('cooking: the burn chance of the followed account on a fire, a range and with gauntlets, and the no-burn level',()=>{
 const code=shell.slice(shell.indexOf('  // Cooking burn chance (RuneLite'),shell.indexOf("  // High alchemy (RuneLite's item prices"));
 const data={'Raw shark':{c:'Shark',lv:80,f:[1,202],r:[1,232],g:[15,270]},'Raw lobster':{c:'Lobster',lv:40,f:[38,332],g:[55,368]}};
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 let lv:any=85;
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>data}),account:()=>({}),curLevel:()=>lv};
 const t=new Function(...Object.keys(env),`${code};return {cookTip,cookOk};`)(...Object.values(env));
 // Shark at 85: fire 174/256 cooks, range 199/256, gauntlets 234/256; a range burns it even at 99 (233/256).
 expect(t.cookTip({name:'Raw shark'})).toBe(' · burn at Cooking 85: fire 32%, range 22%, gauntlets 9% · a range burns it even at 99');
 lv=50;
 expect(t.cookTip({name:'Raw lobster'})).toBe(' · burn at Cooking 50: fire or range 27%, gauntlets 17% · no burns on a range from 74');
 lv=74;expect(t.cookTip({name:'Raw lobster'})).toContain('fire or range 0%, gauntlets 0% · no burns on a range');
 lv=60;expect(t.cookTip({name:'Raw shark'})).toBe(' · Cooking 80 needed to cook');
 lv=null;expect(t.cookTip({name:'Raw shark'})).toBe(' · cooks to Shark at Cooking 80');
 expect(t.cookTip({name:'Shark'})).toBe('');
});

test('the skilling session box shows the burn rate of the cooked foods',()=>{
 const start=shell.indexOf('    const sessionLine=b=>{'),code=shell.slice(start,shell.indexOf('\n',shell.indexOf('% burn rate',start)));
 const cookData={'Raw shark':{c:'Shark'}};
 const sessionLine=new Function('cookData','line','nf','SESSION_VERB',`${code};return sessionLine;`)(cookData,(k:string,v:string)=>k+': '+v+'\n',(n:number)=>String(n),{cooking:'Food cooked'});
 const b:any={goalSkill:'Cooking',flow:{since:0,at:3.6e6,loot:[{name:'Raw shark',count:100},{name:'Shark',count:75},{name:'Burnt shark',count:25}]}};
 expect(sessionLine(b)).toBe('Food cooked: Raw shark 100 · 100/hr\nBurnt: 25 · 25% burn rate\n');
 b.flow.loot=[{name:'Shark',count:10}];
 expect(sessionLine(b)).toBe('Food cooked: Shark 10 · 10/hr\n');
 // One item says nothing about a pace.
 b.flow.loot=[{name:'Crest part',count:1}];
 expect(sessionLine(b)).toBe('Food cooked: Crest part 1\n');
});
test('the overlay says held for a run that a stop file holds, also after a failed job',()=>{
 const line=shell.split('\n').find(l=>l.includes('state=run===')&&l.includes("'held'"))!;
 const state=(race:string|undefined,words='failed')=>new Function('window','S','b','st',line+';return state;')({atlasRace:race?{find:()=>({state:race})}:undefined},{},{name:'A'},()=>['off',words]);
 expect([state('held'),state('waiting'),state('playing','playing'),state('offline'),state(undefined)]).toEqual(['held','waiting','playing','failed','failed']);
});
test('the overlay reads the step code of a quest script in words, and leaves each other phase as it is',()=>{
 const line=shell.split('\n').find(l=>l.includes('const phaseWords='))!,phaseWords=new Function(line+';return phaseWords;')();
 expect(phaseWords('8 499')).toBe('step 8 · tick 499');expect(phaseWords('D 6844')).toBe('step D · tick 6844');
 for(const as of ['Fishing sharks','olaf 1','wall','1 9 key','banked 15.0K'])expect(phaseWords(as)).toBe(as);
});
test('the small boxes over the game escape each part, also the address of the picture',()=>{
 const line=shell.split('\n').find(l=>l.includes('const box=(img,text,title,name)=>'))!,E=(v:any)=>String(v).replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';');
 const html=new Function('E',line+';return box;')(E)('a"><b>','<i>','<u>','"x');
 expect(html).not.toMatch(/<[biu]>/);expect(html.match(/"/g).length).toBe(10);
});

test('high alch: the server value, the profit of a cast after the market buy and a nature rune, no coins',()=>{
 const code=shell.slice(shell.indexOf("  // High alchemy (RuneLite's item prices"),shell.indexOf('  function stackValue(items){'));
 const data={'Rune platebody':65000,'Coins':1,'Steel arrow':12,'Cabbage':1};
 const sync=(v:any)=>({then(f:any){const r=f(v);return sync(r);}});
 const prices:Record<string,any>={'Rune platebody':{value:38000,ask:37000,bid:36000},'Nature rune':{value:250,ask:260,bid:240},'Steel arrow':{value:5,ask:null,bid:null}};
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>data}),price:(i:any)=>{const n=typeof i==='string'?i:i?.name;return /^coins$/i.test(n)?{value:1}:prices[n]??null;},nf:(n:number)=>n.toLocaleString('en-US'),gp:(n:number)=>n.toLocaleString('en-US')+' gp'};
 const t=new Function(...Object.keys(env),`${code};return {alchOf,alchTip,priceTip};`)(...Object.values(env));
 expect(t.alchOf('Rune platebody')).toBe(39000);
 expect(t.alchOf('Cabbage')).toBe(1);
 expect(t.alchOf('Coins')).toBe(null);
 expect(t.alchOf('Unknown')).toBe(null);
 // 39,000 - 37,000 - 260 = 1,740 profit a cast.
 expect(t.alchTip({name:'Rune platebody',count:1})).toBe(' · high alch 39,000 · alch profit +1,740 a cast after the market buy and a nature rune');
 // No market ask: the alch value against the item value.
 expect(t.alchTip({name:'Steel arrow',count:100})).toBe(' · high alch 7 (700 gp for 100) · alch pays 2 more than the value');
 // A loss shows no profit text.
 prices['Rune platebody']={value:40000,ask:39500,bid:39000};
 expect(t.alchTip({name:'Rune platebody',count:1})).toBe(' · high alch 39,000');
 expect(t.priceTip({name:'Coins',count:5})).toBe('');
 expect(t.priceTip({name:'Cabbage',count:1})).toBe(' · high alch 1');
 expect(t.priceTip({name:'Rune platebody',count:1})).toContain('market buy 39,500 / sell 39,000 · high alch 39,000');
});

test('exact alchemy identity reaches tooltips, GE profit, chat and the displayed bank HA total',()=>{
 const alchemy=shell.slice(shell.indexOf("  // High alchemy (RuneLite's item prices"),shell.indexOf('  function stackValue(items){'));
 const ge=shell.slice(shell.indexOf('  function geProfit(i,mode){'),shell.indexOf('  function gePanel(){'));
 const chat=shell.slice(shell.indexOf('  function priceLine(q){'),shell.indexOf('  function chatLookup(text){'));
 const data=JSON.parse(readFileSync(new URL('./client-assets/item-alch.json',import.meta.url),'utf8'));
 const sync=(v:any)=>({then(f:any){return sync(f(v));}}),nf=(n:number)=>n.toLocaleString('en-US'),gp=(n:number)=>nf(n)+' gp';
 const green={id:1135,name:'Dragonhide body',count:2,ask:4000,bid:3000},black={id:2503,name:'Dragonhide body',count:1,ask:4000,bid:3000};
 const noted={id:1136,baseId:1135,name:'Dragonhide body',count:3},ambiguous={name:'Dragonhide body',count:1};
 const S={economy:{supplies:[{id:561,name:'Nature rune',ask:260},green,black],itemValues:{}}};
 const env:any={asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>data}),price:()=>null,nf,gp,S};
 const t=new Function(...Object.keys(env),`${alchemy}${ge}${chat};return {alchOf,alchTip,geProfit,priceLine};`)(...Object.values(env));
 expect(t.alchOf(green)).toBe(4680);expect(t.alchOf(black)).toBe(8088);expect(t.alchOf(noted)).toBe(4680);
 expect(t.alchOf(ambiguous)).toBeNull();expect(t.alchOf('Dragonhide body')).toBeNull();
 expect(t.alchOf({id:999999,name:'Rune platebody'})).toBeNull();expect(t.alchOf('Rune platebody')).toBe(39000);
 expect(t.alchOf({id:995,name:'Other'})).toBeNull();
 expect(t.alchTip(green)).toBe(' · high alch 4,680 (9,360 gp for 2) · alch profit +420 a cast after the market buy and a nature rune');
 expect(t.alchTip(black)).toBe(' · high alch 8,088 · alch profit +3,828 a cast after the market buy and a nature rune');expect(t.alchTip(ambiguous)).toBe('');
 expect(t.geProfit(green,'alch')).toBe(420);expect(t.geProfit(black,'alch')).toBe(3828);expect(t.geProfit({...ambiguous,ask:4000},'alch')).toBeNull();
 expect(t.priceLine('dragonhide body')).toContain('high alch 4,680 gp');
 const bank=shell.slice(shell.indexOf('  function openBank(){'),shell.indexOf('  // Orbs as RuneLite'));
 const current={name:'Worker',bankAt:1,bank:[green,black,noted,ambiguous]},nodes:any={};
 const node=(s:string)=>nodes[s]??=(s==='input'?{value:''}:{insertAdjacentHTML:()=>{},innerHTML:'',textContent:''});
 const modal:any={dataset:{},setAttribute:()=>{},querySelector:node,remove:()=>{}};
 new Function('account','document','hud','window','E','safeName','age','stackValue','gp','icon','qty','priceTip','statTip','alchOf',`${bank};openBank();`)(()=>current,{createElement:()=>modal},{querySelector:()=>null,append:()=>{}},{atlasOperator:()=>true},String,String,String,()=>({value:0,unpriced:0}),gp,()=>'',String,()=>'',()=>'',t.alchOf);
 // Five green bodies (two plain, three noted) and one black body: 5 × 4,680 + 8,088.
 expect(node('.bank-value').textContent).toBe('0 gp · HA 31,488 gp');
});

test('alchemy tooltip profit uses the exact item ask and never borrows a same-name quote',()=>{
 const code=shell.slice(shell.indexOf("  // High alchemy (RuneLite's item prices"),shell.indexOf('  function stackValue(items){'));
 const data={900001:1000,900002:1000,Ring:1000},sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const first={id:900001,name:'Ring',count:1},second={id:900002,name:'Ring',count:1};
 const S={economy:{supplies:[{id:900001,name:'Ring',ask:100},{id:900002,name:'Ring',ask:500},{id:561,name:'Nature rune',ask:260}]}};
 const prices:Record<string,any>={Ring:{value:1000,ask:500},'Nature rune':{value:999,ask:999}};
 const env:any={S,asset:(n:string)=>n,fetch:()=>sync({ok:true,json:()=>data}),price:(i:any)=>prices[typeof i==='string'?i:i?.name]??null,nf:String,gp:String};
 const alchTip=new Function(...Object.keys(env),`${code};return alchTip;`)(...Object.values(env));
 expect(alchTip(first)).toBe(' · high alch 600 · alch profit +240 a cast after the market buy and a nature rune');
 expect(alchTip(second)).toBe(' · high alch 600');
 expect(alchTip({id:900003,baseId:900001,name:'Ring',count:1})).toBe(alchTip(first));
 S.economy.supplies=S.economy.supplies.filter(q=>q.id!==900001);prices.Ring.ask=1;
 expect(alchTip(first)).toBe(' · high alch 600');
});

test('the Wilderness level counts 8 tiles for each level from the south edge of each zone',()=>{
 const code=shell.slice(shell.indexOf('  const wildLevel=p=>'),shell.indexOf('  function infoboxes(){'));
 const wildLevel=new Function(`${code};return wildLevel;`)();
 expect(wildLevel({x:3100,z:3519})).toBe(0);
 expect(wildLevel({x:3100,z:3520})).toBe(1);
 expect(wildLevel({x:3100,z:3527})).toBe(1);
 expect(wildLevel({x:3100,z:3528})).toBe(2);
 expect(wildLevel({x:3100,z:9920})).toBe(1);
 expect(wildLevel({x:2666,z:3600})).toBe(0);
 expect(wildLevel(null)).toBe(0);
});

test('the inventory value is the sum of the item values, and the tooltip counts the items with no value',()=>{
 const code=shell.slice(shell.indexOf('  function invWorth(items){'),shell.indexOf("  // Equipment Stats (the game's"));
 const vals:any={Coins:1,Lobster:150};
 const invWorth=new Function('price','gp',`${code};return invWorth;`)((i:any)=>vals[i.name]!=null?{value:vals[i.name]}:null,(n:number)=>String(n));
 expect(invWorth([{name:'Coins',count:1000},{name:'Lobster',count:2},undefined,{name:'Odd thing',count:1}])).toBe('<p class="game-muted inv-worth" title="The sum of the item values · 1 item has no value">Worth 1300 gp + 1 unpriced</p>');
 expect(invWorth([{name:'Odd thing',count:1}])).toContain('Worth 0 gp + 1 unpriced');
});

test('exact valuation reaches bank totals, inventory, market tooltips and alchemy value comparisons',()=>{
 const S:any={economy:{itemPricesById:{1:{name:'Ring',value:100,ask:null,bid:80},2:{name:'Ring',value:900,ask:null,bid:800},5:{name:'Zero',value:0,ask:null,bid:null}},
  itemPricesByName:{zero:{name:'Zero',value:0,ask:null,bid:null}},itemValues:{Ring:99999},supplies:[]}};
 const sync=(v:any)=>({then(f:any){return sync(f(v));}}),nf=(n:number)=>n.toLocaleString('en-US'),gp=nf;
 const alchemy=shell.slice(shell.indexOf("  // High alchemy (RuneLite's item prices"),shell.indexOf('  function stackValue(items){'));
 const readers=['stackValue','invWorth'].map(name=>shell.split('\n').find(l=>l.startsWith('  function '+name+'('))).join('\n');
 const t=new Function('S','window','fetch','asset','nf','gp',`${pricingSource}${alchemy}${readers};return {price,stackValue,invWorth,priceTip,alchTip};`)
  (S,{},()=>sync({ok:true,json:()=>({1:1000,2:1000,Ring:1000})}),String,nf,gp);
 const first={id:1,name:'Ring',count:2},second={id:2,name:'Ring',count:3},note={id:3,baseId:1,name:'Ring (noted)',count:1};
 const unknown=[{name:'Ring',count:1},{id:999,name:'Ring',count:1},{id:-1,name:'Coins',count:100},{id:1,baseId:undefined,name:'Ring',count:1}];
 const held=[first,second,note,{id:995,name:'Coins',count:10},{id:5,name:'Zero',count:1},...unknown];
 expect(t.stackValue(held)).toEqual({value:3010,unpriced:4});expect(t.invWorth(held)).toContain('Worth 3,010 gp + 4 unpriced');
 expect(t.priceTip(first)).toContain('value 100 gp (200 for 2)');expect(t.priceTip(second)).toContain('value 900 gp (2,700 for 3)');
 expect(t.alchTip(first)).toContain('alch pays 500 more than the value');expect(t.alchTip(second)).not.toContain('more than the value');
 expect(t.price('Ring')).toBeNull();for(const i of unknown)expect(t.price(i)).toBeNull();
 expect(t.price({id:617,name:'Coins'})).toBeNull();expect(t.price({...first,unconfirmed:true})).toBeNull();
 const bank=shell.slice(shell.indexOf('  function openBank(){'),shell.indexOf('  // Orbs as RuneLite'));
 const nodes:any={},node=(s:string)=>nodes[s]??=(s==='input'?{value:''}:{insertAdjacentHTML:()=>{},innerHTML:'',textContent:''}),modal:any={dataset:{},setAttribute:()=>{},querySelector:node,remove:()=>{}};
 new Function('account','document','hud','window','E','safeName','age','stackValue','gp','icon','qty','priceTip','statTip',`${bank};openBank();`)
  (()=>({name:'Worker',bankAt:1,bank:held}),{createElement:()=>modal},{querySelector:()=>null,append:()=>{}},{atlasOperator:()=>true},String,String,String,t.stackValue,gp,()=>'',String,t.priceTip,()=> '');
 expect(node('.bank-value').textContent).toBe('3,010 + 4 unpriced');
});

test('explicit unknown name-price tables and visible variants block legacy name borrowing',()=>{
 for(const itemPricesByName of [null,undefined,{}]){
  const S={economy:{itemPricesByName,itemValues:{Ring:9999}}};expect(pricing(S).price('Ring')).toBeNull();
 }
 const S:any={economy:{itemValues:{Ring:100}},bots:[]};expect(pricing(S).price('Ring')?.value).toBe(100);
 S.bots=[{inventory:[{id:1,name:'Ring'}],bank:[{id:2,name:'Ring'}]}];expect(pricing(S).price('Ring')).toBeNull();
 S.bots=[{inventory:[{id:1,name:'Ring'}],bank:[{id:3,baseId:1,name:'Ring (noted)'}]}];expect(pricing(S).price('Ring')?.value).toBe(100);
 S.economy.supplies=[{id:2,name:'Ring',ask:100}];expect(pricing(S).price('Ring')).toBeNull();
});

test('restock and the fleet coin summary expose incomplete valuation',()=>{
 const start=shell.indexOf('  let pkKits='),end=shell.indexOf("  // Screenshot (RuneLite's Screenshot plugin)");
 const code=shell.slice(start,end),S={economy:{itemPricesByName:{},itemValues:{Ring:9999}}};
 const t=new Function('localStorage','fetch','asset','E','icon','nf','price',`${code};return {setupPanel,set:()=>{pkKits=[{name:'kit',worn:{},carried:[['Ring',2,1]]}];setupKit='kit';}};`)
  ({getItem:()=>null},()=>new Promise(()=>{}),String,String,()=>'',String,pricing(S).price);
 t.set();expect(t.setupPanel({equipment:[],inventory:[],bank:[]})).toContain('≈ 0 gp + 1 unpriced');
 const summary=shell.split('\n').find(l=>l.startsWith('    if(!b){const fleet='))!;
 let html='';new Function('S','window','line','gp','set',`const b=null,race='';${summary}`)
  ({bots:[],vault:{coins:0,countsComplete:false}},{atlasOperator:()=>true},(label:string,value:string)=>label+': '+value,String,(value:string)=>html=value);
 expect(html).toContain('Known vault coins: 0 · partial');
});

test('same-name PvP stock keeps exact values and ambiguous stock suppresses definite kept-item marks',()=>{
 const S:any={economy:{itemPricesById:{1:{name:'Ring',value:100},2:{name:'Ring',value:900}},itemPricesByName:{}},bots:[{name:'Worker'}],roster:[]};
 const pvp=shell.slice(shell.indexOf('  const wildLevel=p=>'),shell.indexOf('  function infoboxes(){'));
 const marks=shell.slice(shell.indexOf("  // Items kept on death (RuneLite's"),shell.indexOf('  function itemCell(item,i,extra'));
 const t=new Function('S','price','priceKey',`${pvp}${marks};return {pvpState,deathMarks,deathCls};`)(S,pricing(S).price,pricing(S).priceKey);
 const b:any={name:'Worker',inWorld:true,pos:{x:3100,z:3600},equipment:[],inventory:[{id:1,name:'Ring',count:3},{id:2,name:'Ring',count:2}]};
 const p=t.pvpState(b);expect(p.risk).toBe(2100);expect(p.kept.map((i:any)=>i.id)).toEqual([2,2,1]);expect(p.keptValue).toBe(1900);
 const known=t.deathMarks(b);expect(t.deathCls(known,b.inventory[0])).toBe(' death-part');expect(t.deathCls(known,b.inventory[1])).toBe(' death-kept');
 b.inventory.push({name:'Ring',count:1});expect(t.pvpState(b).unpriced).toBe(1);expect(t.deathMarks(b)).toBeNull();
});

test('loot screenshots and logout value use existing exact IDs and retain unknown coverage',()=>{
 const S:any={economy:{itemPricesById:{1:{name:'Ring',value:100},2:{name:'Ring',value:900}},itemPricesByName:{}}};
 const b:any={name:'Worker',flow:{loot:[{id:1,name:'Ring',count:1}]}};
 const code=shell.slice(shell.indexOf('  function lootShots(){'),shell.indexOf('  window.atlasShots=')),shots:any[]=[];
 const lootShots=new Function('account','lootSeen','shotCfg','price','priceKey','shotFor','gp',`${code};return lootShots;`)
  (()=>b,new Map(),{loot:500},pricing(S).price,pricing(S).priceKey,(_b:any,_kind:any,text:string)=>shots.push(text),String);
 lootShots();b.flow.loot=[{id:1,name:'Ring',count:2}];lootShots();expect(shots).toEqual([]);
 b.flow.loot=[{id:1,name:'Ring',count:2},{id:2,name:'Ring',count:1}];lootShots();expect(shots).toEqual(['Ring (900)']);
 b.flow.loot.push({name:'Ring',count:100});lootShots();expect(shots.length).toBe(1);
 const session=shell.slice(shell.indexOf('  function sessionText(name){'),shell.indexOf('  function moments(){'));
 const sessionText=new Function('sessionXp','sessionLast','sessionIn','price','nf','gp','dur',`${session};return sessionText;`)
  (new Map([['Worker',{}]]),new Map([['Worker',{xp:{},loot:b.flow.loot}]]),new Map(),pricing(S).price,String,String,String);
 expect(sessionText('Worker')).toBe(': 100 Ring, ≈ 1100 gp of loot + 1 unpriced');
});

test('one of our names in a public chat line is marked, and the mark does not touch other text',()=>{
 const code=shell.slice(shell.indexOf('  function mention(html){'),shell.indexOf('  function renderChat(){'));
 const S={bots:[{name:'Woodenstaff'},{name:'Amp'},{name:'Practice1',practice:true},{name:'Main'}]};
 const mention=new Function('S','safeName',`${code};return mention;`)(S,(n:string)=>n==='Main'?'Hidden':n);
 expect(mention('is woodenstaff a bot? &amp; Main, Practice1')).toBe('is <span class="chat-hl">woodenstaff</span> a bot? &amp; Main, Practice1');
 expect(mention('Woodenstaffs')).toBe('Woodenstaffs');
});

test('a line with key=value pairs keeps the words between them, and a marked name stays out of the tooltip',()=>{
 const code=shell.slice(shell.indexOf('  const KV='),shell.indexOf('  function renderChat(){'));
 const E=(s:unknown)=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]!));
 const {pretty,mention}=new Function('S','safeName','E',`${code};return {pretty,mention};`)({bots:[{name:'Woodenstaff'}]},(n:string)=>n,E);
 expect(pretty('t=1200 mined iron ore total=57 done')).toBe('<span title="t=1200 mined iron ore total=57 done">tick 1,200 mined iron ore · total 57 done</span>');
 expect(mention(pretty('Woodenstaff hp=10 str=20'))).toBe('<span title="Woodenstaff hp=10 str=20"><span class="chat-hl">Woodenstaff</span> hp 10 · str 20</span>');
});
test('the Quest Journal fleet view counts each quest over our accounts and colours it',()=>{
 const src=readFileSync(new URL('./client-shell.js',import.meta.url),'utf8');
 const code=src.slice(src.indexOf("  let questScope='account';"),src.indexOf('  function gamePanel(){'));
 const bots=[{name:'Alpha',quests:[{name:'Cook\'s Assistant',state:'complete'},{name:'Imp Catcher',state:'started'}]},{name:'Bravo',quests:[{name:'Cook\'s Assistant',state:'complete'},{name:'Imp Catcher',state:'not started'}]},{name:'Prac',practice:true,quests:[{name:'Imp Catcher',state:'complete'}]}];
 const run=(detail:string|null,filter='all')=>new Function('S','E','safeName',`let questDetail=${JSON.stringify(detail)},questFilter=${JSON.stringify(filter)},questQuery='';${code};return fleetQuests();`)({bots},(s:any)=>String(s),(s:any)=>s);
 const list=run(null);
 expect(list).toContain('1 of 2 done by an account · 1 by all 2');
 expect(list).toMatch(/color:#00ff00" data-quest="Cook's Assistant"[^>]*><span>Cook's Assistant<\/span><span>2\/2/);
 expect(list).toMatch(/color:#ffff00" data-quest="Imp Catcher"[^>]*><span>Imp Catcher<\/span><span>0\/2/);
 const detail=run('Imp Catcher');
 expect(detail).toContain('<span style="color:#ffff00" title="started">Alpha</span><span style="color:#ff0000" title="not started">Bravo</span>');
 expect(run(null,'completed')).not.toContain('Imp Catcher');
});

test('the fleet Quest Journal explains empty searches and keeps absent observations distinct',()=>{
 const code=shell.slice(shell.indexOf("  let questScope='account';"),shell.indexOf('  function gamePanel(){'));
 const bots=[{name:'Worker',quests:[{name:'Imp Catcher',state:'not started'}]}];
 const run=(query='',filter='all',seen:any[]=bots)=>new Function('S','E','safeName','questQuery','questFilter',`let questDetail=null;${code};return fleetQuests();`)({bots:seen},String,String,query,filter);
 expect(run('  iMp  ')).toContain('data-quest="Imp Catcher"');
 expect(run('Dragon')).toContain('No quests match your search or filter.');expect(run('Dragon')).not.toContain('data-quest="Imp Catcher"');
 expect(run('','completed')).toContain('No quests match your search or filter.');
 expect(run('Dragon','all',[])).toContain('No account reports its quests.');expect(run('Dragon','all',[])).not.toContain('No quests match');
});
test('PvP Tools: risk, the 3 kept items, and only the players the server lets attack',()=>{
 const code=shell.slice(shell.indexOf('  const wildLevel=p=>'),shell.indexOf('  function infoboxes(){'));
 const S={economy:{itemValues:{'Rune scimitar':15000,'Shark':800,'Amulet of power':3000}},bots:[{name:'Ours1'},{name:'Mate'}],
  roster:[['Near',3100,3700,0,72],['Far',3100,3740,0,72],['Strong',3101,3701,0,95],['Mate',3100,3701,0,70],['Outside',3100,3500,0,70],['Upstairs',3100,3700,1,70]]};
 const {pvpState}=new Function('S','price',`${code};return {pvpState};`)(S,pricing(S).price);
 // Wilderness level at z 3700 is 23: combat 70 can fight 47-93.
 const p=pvpState({name:'Ours1',inWorld:true,combat:70,pos:{x:3102,z:3702,level:0},equipment:[{name:'Rune scimitar',count:1},{name:'Amulet of power',count:1}],inventory:[{name:'Shark',count:20}]});
 expect(p.wild).toBe(23);
 expect(p.risk).toBe(15000+3000+16000);
 expect(p.kept.map((k:any)=>k.name)).toEqual(['Rune scimitar','Amulet of power','Shark']);
 expect(p.keptValue).toBe(18800);expect(p.lost).toBe(34000-18800);
 // Far is 38 tiles away, Strong is 25 levels apart, Mate is ours, Outside is not in the Wilderness, Upstairs is on another floor.
 expect(p.threats.map((t:any)=>t.name)).toEqual(['Near']);
 expect(pvpState({name:'Ours1',inWorld:false})).toBeNull();
 // Multi-way zone detection uses the loaded multiLines half-open edge parity.
 const multiLines=[[3064,3624,3064,3632,0],[3072,3624,3072,3632,0],[3064,3624,3072,3624,0],[3064,3632,3072,3632,0]];
 const withMulti=new Function('S','price','multiLines',`${code};return {pvpState};`)(S,pricing(S).price,multiLines).pvpState;
 expect(withMulti({name:'Ours1',inWorld:true,combat:70,pos:{x:3064,z:3624,level:0},equipment:[],inventory:[]}).multi).toBe(true);
 expect(withMulti({name:'Ours1',inWorld:true,combat:70,pos:{x:3072,z:3624,level:0},equipment:[],inventory:[]}).multi).toBe(false);
 expect(withMulti({name:'Ours1',inWorld:true,combat:70,pos:{x:3068,z:3632,level:0},equipment:[],inventory:[]}).multi).toBe(false);
});
test('the death recap card shows the tile, the last hit, hitsplats and what the death took',()=>{
 const code=shell.slice(shell.indexOf('  let recap={name:null'),shell.indexOf('  // Quest Journal, Fleet view'));
 const wild=shell.slice(shell.indexOf('  const wildLevel=p=>'),shell.indexOf('  const canAttack='));
 const {recapHtml}=new Function('E','safeName','age','icon','qty','document','window','put','minimap',`${wild};${code};return {recapHtml};`)(String,(s:any)=>s,()=>'5m',(n:any)=>`[${typeof n==='string'?n:n.name}]`,(n:number)=>`(${n})`,{createElement:()=>({})},{atlasOperator:()=>true},()=>{},()=>{});
 const html=recapHtml({name:'Alpha',state:'ok',data:{at:1,pos:{x:3100,z:3700,level:0},killer:'Goondelf (level 80)',hits:[{tick:11,damage:6,source:'Goondelf (level 80)'},{tick:12,damage:0,source:'Goondelf (level 80)'}],hp:[[10,10],[11,4],[12,0]],actions:[{tick:11,type:'eatFood'}],carried:[{name:'Shark',count:5}],kept:[],lost:[{name:'Shark',count:5}],script:'scripts/pk.ts',tick:12}});
 expect(html).toContain('Tile 3100, 3700');expect(html).toContain('Wilderness 23');
 expect(html).toContain('Last hit: <b>Goondelf (level 80)</b>');
 expect(html).toContain('<span class="hitsplat" title="tick 11 · Goondelf (level 80)">6</span><span class="hitsplat zero"');
 expect(html).toContain('Lost</div><div class="recap-items"><span class="recap-item" title="Shark × 5">[Shark](5)</span>');
 expect(html).toContain('pk.ts · tick 12');
 expect(recapHtml({name:'Alpha',state:'none'})).toContain('No death in the newest tick records');
});
test('the death recap is read again for a newer death, and while it waits for the respawn after 30 s',()=>{
 const code=shell.slice(shell.indexOf('  // A recap belongs to one reported death'),shell.indexOf('  function recapHtml(r){'));
 const t=new Function('window','S','paintRecap','minimap','fetch',`${code};return {recapStale,set:(r)=>{recap=r;}};`)({atlasOperator:()=>true},{bots:[]},()=>{},()=>{},()=>new Promise(()=>{}));
 const b={name:'Alpha',death:{at:100}};
 t.set({name:'Alpha',state:'ok',data:{kept:[]},deathAt:100,at:Date.now()});expect(t.recapStale(b)).toBe(false);
 const D=1_000_000_000,b2={name:'Alpha',death:{at:D}};
 t.set({name:'Alpha',state:'ok',data:{kept:[],at:D-60_000},deathAt:D,at:Date.now()-31_000});expect(t.recapStale(b2)).toBe(false);
 t.set({name:'Alpha',state:'ok',data:{kept:[],at:D-20*60_000},deathAt:D,at:Date.now()-31_000});expect(t.recapStale(b2)).toBe(true);
 t.set({name:'Alpha',state:'ok',data:{kept:[],at:D-20*60_000},deathAt:D,at:Date.now()});expect(t.recapStale(b2)).toBe(false);
 expect(t.recapStale({...b,death:{at:200}})).toBe(true);
 t.set({name:'Alpha',state:'ok',data:{kept:null},deathAt:100,at:Date.now()-31_000});expect(t.recapStale(b)).toBe(true);
 t.set({name:'Alpha',state:'ok',data:{kept:null},deathAt:100,at:Date.now()});expect(t.recapStale(b)).toBe(false);
 for(const state of ['none','error']){t.set({name:'Alpha',state,data:null,deathAt:100,at:Date.now()-31_000});expect(t.recapStale(b)).toBe(true);t.set({name:'Alpha',state,data:null,deathAt:100,at:Date.now()});expect(t.recapStale(b)).toBe(false);}
 expect(t.recapStale({name:'Alpha'})).toBe(false);expect(t.recapStale({...b,practice:true})).toBe(false);
});
test('Party: a card per PK account with hitpoints, prayer, run, food and a red edge when hurt',()=>{
 const code=shell.slice(shell.indexOf('  const PK_GOAL='),shell.indexOf('  function worldPanel(){'));
 const now=1_000_000;
 const S={bots:[
  {name:'Tribrid1',inWorld:true,at:now,hpAt:now,combat:90,goal:'pk roam edgeville',pos:{x:3093,z:3500,level:0},hp:{now:30,max:99},runEnergy:55,skills:[{name:'Prayer',level:70,currentLevel:40}],inventory:[{name:'Shark',count:1},{name:'Shark',count:1},{name:'Rune scimitar',count:1}]},
  {name:'Fisher',inWorld:true,goal:'fish sharks',pos:{x:2600,z:3400,level:0}},
  {name:'Offline',inWorld:false,goal:'pk'},
 ]};
 const {partyBox}=new Function('S','E','safeName','itemStats','wildLevel','pvpState','Date',`${healthSource}${code};return {partyBox};`)(S,String,(s:any)=>s,{Shark:'heals 20'},()=>0,()=>null,{now:()=>now});
 const html=partyBox();
 expect(html).toContain('1 PK account');expect(html).toContain('Tribrid1');expect(html).not.toContain('Fisher');expect(html).not.toContain('Offline');
 expect(html).toContain('party-card party-alert');
 expect(html).toContain('<span>30 / 99</span>');expect(html).toContain('<span>40 / 70</span>');
 expect(html).toContain('Run <b>55%</b>');expect(html).toContain('Food <b>2</b>');
 // In multi-way Wilderness with zero observed food, the card alerts and marks both multi-way depth and Food 0.
 const empty=new Function('S','E','safeName','itemStats','wildLevel','pvpState','Date',`${healthSource}${code};return {partyBox};`)(
  {bots:[{name:'Multi0',inWorld:true,at:now,hpAt:now,combat:90,goal:'pk',pos:{x:3078,z:3632,level:0},hp:{now:95,max:99},runEnergy:90,skills:[{name:'Prayer',level:70,currentLevel:70}],inventory:[]}]},
  String,(s:any)=>s,{Shark:'heals 20'},()=>14,()=>({threats:[],multi:true}),{now:()=>now}).partyBox();
 expect(empty).toContain('party-card party-alert');
 expect(empty).toContain('combat 90 · wildy 14 · multi');
 expect(empty).toContain('<span class="xp-bad">Food <b>0</b></span>');
});
test('historical shared HP stays dated in the party and orb without becoming current danger or full health',()=>{
 const now=1_000_000,old=now-400_000,server='rs-sdk-demo.fly.dev';
 const [row]=remoteBots([{side:'cloud',at:now,accounts:[{name:'Worker',server,at:old,skills:[{name:'Hitpoints',level:30,currentLevel:0}]}]}],
  new Set(),new Map([['worker',{x:3200,z:3200,level:0,combat:20,seen:now}]]),new Map(),now);
 row.goal='pk';expect(row.inWorld).toBe(true);expect(row.fresh).toBe(true);expect(row.hpAt).toBe(old);
 const code=shell.slice(shell.indexOf('  const PK_GOAL='),shell.indexOf('  function worldPanel(){'));
 const card=new Function('S','E','safeName','itemStats','wildLevel','pvpState','Date',`${healthSource}${code};return partyCard;`)
  ({bots:[row]},String,String,{},()=>0,()=>null,{now:()=>now});
 expect(card(row)).toContain('<span>0 / 30</span>');expect(card(row)).toContain('Hitpoints · observed 6m ago');expect(card(row)).not.toContain('party-alert');
 const start=shell.indexOf('    const health=recordedHp(b)'),orbs=shell.slice(start,shell.indexOf('if(orbBox._h!==orbHtml)',start));
 const orb=new Function('b','Date','hud','level','orbColour','E',`${healthSource}${orbs};return orbHtml;`);
 const render=(b:any)=>orb(b,{now:()=>now},{querySelector:()=>({})},()=>null,()=> 'red',String);
 expect(render(row)).toContain('Hitpoints: 0 / 30 · observed 6m ago');expect(render(row)).toContain('color:#b8b8b8');
 const fresh={...row,at:now,hpAt:now};expect(card(fresh)).toContain('party-alert');expect(render(fresh)).not.toContain('observed');expect(render(fresh)).toContain('color:red');
 for(const hpAt of [null,undefined,0,now+1]){
  const unknown={...fresh,hpAt};expect(card(unknown)).toContain('<span>? / ?</span>');expect(card(unknown)).not.toContain('party-alert');expect(render(unknown)).not.toContain('orb-hp');
 }
 const skills=[{name:'Hitpoints',level:30}],baseOnly={name:'Worker',at:now,skills,...healthObservation({at:now,skills},now)};
 expect(render(baseOnly)).not.toContain('orb-hp');
 const skillStart=shell.indexOf("    if(selectedTab==='skills')"),skillCode=shell.slice(skillStart,shell.indexOf('\n    else if',skillStart));
  const skillHtml=new Function('b','Date',`${healthSource}const selectedTab='skills',skills=['Hitpoints'],reported=()=>true,legacySlayerSlot=()=>null,level=()=>b.skills[0],asset=String,skillFile=String,realSkill=()=>true,combatLine=()=>'',bankedLine=()=>'';${reportedTotalSource}let html='';${skillCode};return html;`)
  (baseOnly,{now:()=>now});
 expect(skillHtml).toContain('<span>—<small>/30</small>');expect(skillHtml).not.toContain('<span>30<small>/30</small>');
});
test('respawn timers: the time left is the base scaled by the players online, less the time since the rock was taken',()=>{
 const code=shell.slice(shell.indexOf("  // Respawn timers (RuneLite's Mining"),shell.indexOf("  // Party (RuneLite's Party panel)"));
 const S={world:{tickMs:400},roster:Array.from({length:2000},(_,i)=>['p'+i,0,0,0,3])};
 const t=new Function('S','asset','fetch','setInterval','E','$','location',`${code};return {respawnRows,set:(d,r)=>{depletedNow=d;resources=r;}};`)(S,(n:string)=>n,()=>new Promise(()=>{}),()=>0,String,()=>null,{origin:''});
 const res={kinds:{2106:{name:'Runite rock',base:1200,min:null,max:null},1281:{name:'Oak tree',base:null,min:120,max:199}},depleted:[450],byTile:new Map([['3059,3884,0',2106],['3000,3000,0',1281]])};
 t.set({tick:110,at:1000,list:[[3059,3884,0,450,100],[3000,3000,0,1342,null],[1,1,0,450,100]]},res);
 const rows=t.respawnRows(1000);
 // 2,000 players halve the base: 600 ticks of 0.4 s = 240 s, less 10 ticks = 4 s.
 expect(rows[0]).toEqual({name:'Runite rock',x:3059,z:3884,l:0,left:236,range:null,total:240});
 // A start the view did not see has no countdown; a tile with no resource is left out.
 expect(rows[1]).toMatchObject({name:'Oak tree',left:null,range:null});
 expect(rows.length).toBe(2);
});

test('respawn observations clear on manual 2D and renderer fallback, and a retry waits for new observations',()=>{
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
 const respawn=shell.slice(shell.indexOf("  // Respawn timers (RuneLite's Mining"),shell.indexOf("  // Party (RuneLite's Party panel)"));
 const modes=html.slice(html.indexOf('function setMode('),html.indexOf('// A failed 3D view'));
 const failure=html.slice(html.indexOf('const VIEWER_RETRY_MS='),html.indexOf('async function request3D(){'));
 const hook=shell.split('\n').find(line=>line.includes('const previousSetMode=setMode;'))!;
 const nodes=new Map(),timers:Array<()=>void>=[],$=(key:string)=>{if(!nodes.has(key))nodes.set(key,{removeAttribute(){},classList:{toggle(){}},style:{},contentWindow:{postMessage(){}}});return nodes.get(key);};
 const resources={kinds:{2106:{name:'Runite rock',base:1200}},depleted:[450],byTile:new Map([['3059,3884,0',2106]])};
 const env:any={S:{bots:[],world:{tickMs:400},roster:[]},Date:{now:()=>1000},asset:String,fetch:()=>new Promise(()=>{}),setInterval:()=>0,setTimeout:(fn:()=>void)=>{timers.push(fn);return timers.length;},clearTimeout:()=>{},E:String,$,location:{origin:'o'},globalThis:{},document:{hidden:false,addEventListener(){}},res:resources};
 const ui=new Function(...Object.keys(env),`let mode='3d',VIEWER={state:'ready',origin:'o'},VIEWER_REQUEST=0,VIEWER_TIMER,rswFor=null;const sel=null,selectedPlugin='world',body={dataset:{plugin:'world'}},showViewerStatus=()=>{},syncWorld=()=>{},drawMap=()=>{},wallSync=()=>{},focusPaint=()=>{};let card='';${respawn}${modes}${failure}${hook}
 function refreshWorld(){card=respawnBox();}
 function request3D(){VIEWER={...VIEWER,state:'loading'};setMode('3d',true);}
 return {report:()=>{depletedNow={tick:110,at:1000,list:[[3059,3884,0,450,100]]};resources=res;refreshWorld();},mode:setMode,fail:viewerUnavailable,retry:retryViewer,request:request3D,ready:()=>{VIEWER={...VIEWER,state:'ready'};refreshWorld();},state:()=>({mode,rows:respawnRows(1000),card,list:depletedNow.list})};`)(...Object.values(env));
 for(const reason of ['manual','failure']){
  ui.ready();ui.mode('3d',true);ui.report();expect(ui.state().rows).toHaveLength(1);expect(ui.state().card).toContain('Runite rock');
  if(reason==='manual')ui.mode('2d');else ui.fail('graphics context lost');expect(ui.state().mode).toBe('2d');expect(ui.state().list).toEqual([]);expect(ui.state().rows).toEqual([]);expect(ui.state().card).not.toContain('Respawns');
  if(reason==='manual')ui.request();else ui.retry();expect(ui.state().mode).toBe('3d');expect(ui.state().rows).toEqual([]);ui.ready();expect(ui.state().card).not.toContain('Respawns');
  ui.report();expect(ui.state().rows).toHaveLength(1);expect(ui.state().card).toContain('Runite rock');
 }
});

test('queued depletion reports cannot repopulate an unloaded or loading viewer but ready reports still clear and refill',()=>{
 const code=shell.split('\n').find(line=>line.startsWith("  window.addEventListener('message',e=>{if(e.origin!==location.origin"))!;
 const frame={},report=[[3059,3884,0,450,100]],window:any={addEventListener:(_kind:string,fn:any)=>{window.receive=fn;}};
 const ui=new Function('window','$','location','Date',`let mode='3d',VIEWER={state:'ready',feed:null},depletedNow={tick:0,list:[],at:0},refreshes=0;const selectedPlugin='world',body={dataset:{plugin:'world'}},wallMessage=()=>{},wallFrameKey=()=>{},refreshWorld=()=>{refreshes++;};${code}
 return {set:(m,state,feed=null)=>{mode=m;VIEWER={state,feed};depletedNow={tick:0,list:[],at:0};refreshes=0;},feed:value=>{VIEWER.feed=value;},value:()=>({depletedNow,refreshes})};`)(window,()=>({contentWindow:frame}),{origin:'o'},{now:()=>1000});
 const deliver=(list:any[]=report)=>window.receive({origin:'o',source:frame,data:{atlasDepleted:{tick:110,list}}});
 for(const [mode,state] of [['2d','idle'],['2d','unavailable'],['3d','loading'],['3d','checking']]){
  ui.set(mode,state);deliver();expect(ui.value().depletedNow.list).toEqual([]);expect(ui.value().refreshes).toBe(0);
 }
 ui.set('3d','ready');deliver();expect(ui.value().depletedNow.list).toEqual(report);expect(ui.value().refreshes).toBe(1);
 ui.feed(false);deliver([]);expect(ui.value().depletedNow.list).toEqual([]);expect(ui.value().refreshes).toBe(2);
 ui.feed(true);deliver();expect(ui.value().depletedNow.list).toEqual(report);
});
test('the XP Tracker account list sorts by XP an hour, or by idle ticks',()=>{
 const line=shell.split('\n').find(l=>l.includes("live.sort(waste?"))!.trim();
 const run=(xpSort:string)=>{const live=[{name:'A',xpPerHour:10,timeline:'xxxx'},{name:'B',xpPerHour:30,timeline:'iiii'},{name:'C',timeline:'xxii'}];const idle=(x:any)=>window.efficiency(x.timeline);new Function('live','waste','idle',line)(live,xpSort==='waste',idle);return live.map(x=>x.name).join('');};
 const window:any={efficiency:(t:string)=>t.split('').filter(c=>c==='i').length};
 expect(run('rate')).toBe('BAC');expect(run('waste')).toBe('BCA');
});
test('3D highlights: one overlay message with threats, rivals, fought npcs, labels, lines, the death tile and pies',()=>{
 const code=shell.slice(shell.indexOf('  // Highlights in the 3D view'),shell.indexOf("  // Respawn timers (RuneLite's Mining"));
 const b={name:'Alpha',inWorld:true,pos:{x:3100,z:3700,level:0},combat:70};
 const env={S:{economy:{itemValues:{'Rune scimitar':15000}},rivals:[{rows:[{name:'Goondelf'},{name:'Bad Name!'},{name:'Ours',fleet:true}]}]},account:()=>b,asset:(n:string)=>n,fetch:()=>new Promise(()=>{}),localStorage:{getItem:()=>null,setItem:()=>{}},window:{atlasCam3d:{x:3100,z:3700,at:Date.now()}},
  wildLevel:()=>23,pvpState:()=>({threats:[{name:'Near'}]}),recap:{state:'ok',name:'Alpha',data:{pos:{x:3101,z:3702,level:0}}},respawnRows:()=>[{x:3059,z:3884,l:0,left:30,total:120},{x:1,z:1,l:0,left:null,total:null}],VIEWER:{state:'loading'},$:()=>null,nf:String,location:{origin:''}};
 const t=new Function(...Object.keys(env),`${code};return {overlayMessage,setLines:(l)=>{multiLines=l;},setTargets:(t,who='Alpha')=>{recentTargets=t;targetsFor=who;}};`)(...Object.values(env));
 t.setLines([[3120,3712,3120,3720,0],[100,100,108,100,0],[3130,3520,3130,3968,0]]);t.setTargets([2181]);
 const o=t.overlayMessage();
 expect(o.players).toEqual({goondelf:'#00ffff',near:'#ff0000'});
 expect(o.npcs).toEqual([{types:[2181],colour:'#00ffff'}]);
 expect(o.ground).toEqual({prices:{'Rune scimitar':15000},min:1000});
 expect(o.lines).toContainEqual({x0:3120,z0:3712,x1:3120,z1:3720,l:0,colour:'#ff0000'});
 // A long edge through the camera area keeps its part near the camera, though its middle is 204 tiles away.
 expect(o.lines).toContainEqual({x0:3130,z0:3640,x1:3130,z1:3760,l:0,colour:'#ff0000'});
 expect(o.lines.some((l:any)=>l.x0===100)).toBe(false);
 expect(o.lines).toContainEqual({x0:3040,z0:3672,x1:3160,z1:3672,l:0,colour:'#ffff00',label:'Level 20'});
 expect(o.tiles).toEqual([{x:3101,z:3702,l:0,colour:'#ff0000',fill:true,label:'Death'}]);
 // Another watched account starts with no fought npcs.
 t.setTargets([2181],'Other');expect(t.overlayMessage().npcs).toEqual([]);
 expect(o.pies).toEqual([{x:3059,z:3884,l:0,p:0.75}]);
});
test('Skill Calculator: XP left to the target, the time at the rate, and each action with its count',()=>{
 const code=shell.slice(shell.indexOf('  // Skill Calculator (RuneLite\'s)'),shell.indexOf("  const XP_STORE='atlas-xp-baselines';"));
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const t=new Function('window','asset','fetch','E','icon','nf','dur','skillEntry',`${code};return {calcBox,set:(s,t,a)=>{calcSkill=s;calcTarget=t;skillActions=a;}};`)({atlasXp:X},(n:string)=>n,()=>new Promise(()=>{}),String,(n:string)=>`[${n}]`,(n:number)=>String(n),(ms:number)=>Math.round(ms/60000)+'m',(list:any[],n:string)=>list?.find((s:any)=>s.name===n));
 const xp=X.xpForLevel(60)+10;
 t.set('Woodcutting',61,{woodcutting:[['Willow logs',30,67.5,[],['Willow logs']],['Yew logs',60,175,[],['Yew logs']],['Magic logs',75,250,[],['Magic logs']]]});
 const left=X.xpForLevel(61)-xp,html=t.calcBox({skills:[{name:'Woodcutting',xp}]},{rate:left});
 expect(html).toContain('Current <b>60</b>');expect(html).toContain('value="61"');
 expect(html).toContain(`<b>${left}</b> xp left`);expect(html).toContain('TTL 60m');
 expect(html).toContain(`<span class="calc-count">${Math.ceil(left/175)}</span>`);
 expect(html).toMatch(/calc-row calc-locked"[^>]*>\[Magic logs\]/);
 t.set('Woodcutting',99,{woodcutting:[]});
 const maxed=t.calcBox({skills:[{name:'Woodcutting',xp:X.xpForLevel(99)+10}]},{rate:100});
 expect(maxed).toContain('Target <b>99 · complete</b>');expect(maxed).not.toContain('data-calc-target');expect(maxed).not.toContain('min="100"');
 t.set(null,null,null);expect(t.calcBox({skills:[]},null)).toBe('');
});

function xpPanelHarness(initial:any){
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const code=shell.slice(shell.indexOf("  const XP_STORE='atlas-xp-baselines';"),shell.indexOf('  // Hiscore plugin'));
 let bot=initial,stored='{}',now=1000;
 const nodes:any={},node=(selector:string)=>nodes[selector]??={innerHTML:'',textContent:''};
 const panel={querySelector:node,contains:()=>false};
 const api=new Function('body','account','window','Date','localStorage','document','put','E','safeName','nf','dur','efficiencyBox','calcBox','asset','skillFile','skillEntry',`let calcSkill=null,calcTarget=null,calcAccount=null,xpHideMaxed=false;${code};return {refreshXp,hide:v=>{xpHideMaxed=v;}};`)
  ({querySelector:()=>panel},()=>bot,{atlasXp:X,atlasOperator:()=>true},{now:()=>now},{getItem:()=>stored,setItem:(_key:string,value:string)=>{stored=value;}},{activeElement:null},(el:any,html:string)=>{el.innerHTML=html;},String,String,String,String,()=>'',()=>'',String,String,(list:any[],n:string)=>list?.find((s:any)=>s.name===n));
 return {...api,node,stored:()=>JSON.parse(stored),update:(value:any)=>{bot=value;now+=60_000;api.refreshXp();}};
}

test('XP baselines for newly observed skills survive the panel storage reload',()=>{
 const start={name:'Worker',started:100,skills:[{name:'Attack',xp:0}]};
 const panel=xpPanelHarness(start);panel.refreshXp();
 panel.update({...start,skills:[...start.skills,{name:'Mining',xp:1000}]});
 expect(panel.stored().Worker.xp.Mining).toBe(1000);
 panel.update({...start,skills:[...start.skills,{name:'Mining',xp:1400}]});
 expect(panel.node('.xp-results').innerHTML).toContain('+400 xp');
 expect(panel.node('.xp-stats').innerHTML).toContain('XP gained <b>400</b>');
});

test('Hide maxed explains filtered rows while retaining their positive XP total',()=>{
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const start={name:'Worker',started:100,skills:[{name:'Cooking',xp:X.xpForLevel(99)}]};
 const panel=xpPanelHarness(start);panel.refreshXp();
 panel.update({...start,skills:[{name:'Cooking',xp:X.xpForLevel(99)+50}]});
 expect(panel.node('.xp-results').innerHTML).toContain('+50 xp');
 panel.hide(true);panel.refreshXp();
 expect(panel.node('.xp-stats').innerHTML).toContain('XP gained <b>50</b>');
 expect(panel.node('.xp-results').innerHTML).toContain('Maxed skills are hidden.');
 expect(panel.node('.xp-results').innerHTML).not.toContain('No XP gained');
});
test('skilling highlights and the trail: the resource of the top loot item near the account, fishing spots, the walked path',()=>{
 const code=shell.slice(shell.indexOf('  // Highlights in the 3D view'),shell.indexOf("  // Respawn timers (RuneLite's Mining"));
 const b:any={name:'Alpha',inWorld:true,pos:{x:3100,z:3400,level:0},goalSkill:'Woodcutting',flow:{since:0,at:3_600_000,loot:[{name:'Logs',count:3},{name:'Yew logs',count:40}]}};
 const S:any={economy:{itemValues:{}},bots:[b]};
 const env:any={S,D:{rival:new Set()},account:()=>b,asset:(n:string)=>n,fetch:()=>new Promise(()=>{}),localStorage:{getItem:()=>null,setItem:()=>{}},window:{},
  wildLevel:()=>0,pvpState:()=>null,recap:{state:'none'},respawnRows:()=>[],VIEWER:{state:'loading'},$:()=>null,nf:String,location:{origin:''},
  resources:{kinds:{1:{name:'Yew tree'},2:{name:'Oak tree'},3:{name:'Iron rock'}},tiles:[[3105,3402,0,1],[3104,3400,0,2],[3130,3400,0,1],[3101,3401,0,3]]}};
 const t=new Function(...Object.keys(env),`${code};return {overlayMessage,trackTrails,resourceOf,setFish:(f)=>{fishingTypes=f;}};`)(...Object.values(env));
 expect([t.resourceOf('Yew logs'),t.resourceOf('Achey tree logs'),t.resourceOf('Iron ore'),t.resourceOf('Coal'),t.resourceOf('Shark')]).toEqual(['Yew tree','Achey tree','Iron rock','Coal rock',null]);
 t.trackTrails();b.pos={x:3101,z:3400,level:0};t.trackTrails();b.pos={x:3102,z:3401,level:0};t.trackTrails();
 let o=t.overlayMessage();
 // Only the yew within 15 tiles: not the oak, not the yew 30 tiles away, not the rock.
 expect(o.tiles).toEqual([{x:3105,z:3402,l:0,colour:'#00ffff'}]);
 expect(o.lines.filter((l:any)=>l.colour==='#ffff00').length).toBe(2);
 b.goalSkill='Fishing';b.flow={since:0,at:1,loot:[]};t.setFish([233,309]);o=t.overlayMessage();
 expect(o.npcs).toContainEqual({types:[233,309],colour:'#00ffff'});
});
test('agility obstacles, Ground markers, failure markers and the NPC finder in the 3D view',()=>{
 const code=shell.slice(shell.indexOf('  // Highlights in the 3D view'),shell.indexOf("  // Respawn timers (RuneLite's Mining"));
 const b:any={name:'Alpha',inWorld:true,pos:{x:2474,z:3436,level:0},goalSkill:'Agility'};
 const failed:any={name:'Beta',inWorld:false,pos:{x:2480,z:3440,level:0},lastRes:{at:Date.now()-60_000,ok:false,died:false,text:'fail travel to Ardougne failed: timeout far walk: tick stream stalled'}};
 const old:any={name:'Gamma',inWorld:false,pos:{x:2481,z:3441,level:0},lastRes:{at:Date.now()-2*86_400_000,ok:false,text:'fail x'}};
 const S:any={economy:{itemValues:{}},bots:[b,failed,old]},saved:Record<string,string>={'atlas-ground-marks':JSON.stringify([{x:2470,z:3430,l:0,c:'#00ff00'},{x:2700,z:3430,l:0,c:'#00ff00'}])};
 const env:any={S,D:{rival:new Set()},account:()=>b,asset:(n:string)=>n,fetch:()=>new Promise(()=>{}),localStorage:{getItem:(k:string)=>saved[k]??null,setItem:(k:string,v:string)=>{saved[k]=v;}},window:{},
  wildLevel:()=>0,pvpState:()=>null,recap:{state:'none'},respawnRows:()=>[],VIEWER:{state:'loading'},$:()=>null,nf:String,E:String,location:{origin:''},resources:null,safeName:String,miniView:{cx:2474,cz:3436,PX:4}};
 const t=new Function(...Object.keys(env),`${code};return {overlayMessage,toggleMark,finderMatches,finderList,failReason,set:(a,n,p)=>{agilityTiles=a;npcSpawns=n;finderPick=p;}};`)(...Object.values(env));
 t.set([[2474,3435,0,'Walk-across'],[2474,3435,1,'Climb'],[2500,3435,0,'Climb-over']],[['Hill Giant',28,28,[2470,3440,0,3100,9840,0]],['Giant rat',3,3,[3200,3200,0]]],null);
 let o=t.overlayMessage();
 // The obstacle within 15 tiles on the account's floor; the near marker; the recent failure, not the 2-day-old one.
 expect(o.tiles).toContainEqual({x:2474,z:3435,l:0,colour:'#00ff00',label:'Walk-across'});
 expect(o.tiles.filter((x:any)=>x.label==='Climb'||x.label==='Climb-over')).toEqual([]);
 expect(o.tiles).toContainEqual({x:2470,z:3430,l:0,colour:'#00ff00'});
 expect(o.tiles.some((x:any)=>x.x===2700)).toBe(false);
 expect(o.tiles).toContainEqual({x:2480,z:3440,l:0,colour:'#ff9900',fill:true,label:'Beta: travel to Ardougne failed · tick stream stalled'});
 expect(o.tiles.some((x:any)=>x.x===2481)).toBe(false);
 // A marker toggles off and on, and stays in this browser.
 expect(t.toggleMark(2470,3430,0)).toBe(false);expect(JSON.parse(saved['atlas-ground-marks']!).length).toBe(1);
 expect(t.toggleMark(2471,3431,0)).toBe(true);expect(t.overlayMessage().tiles).toContainEqual({x:2471,z:3431,l:0,colour:'#ffff00'});
 // The finder: names that start with the text first, then the pick's near spawns in pink.
 expect(t.finderMatches('gi').map((r:any)=>r[0])).toEqual(['Giant rat','Hill Giant']);
 expect(t.finderMatches('g')).toEqual([]);
 t.set(null,[['Hill Giant',28,28,[2470,3440,0,3100,9840,0]]],'Hill Giant');
 expect(t.overlayMessage().tiles).toContainEqual({x:2470,z:3440,l:0,colour:'#ff66ff',label:'Hill Giant (28)'});
 expect(t.overlayMessage().tiles.some((x:any)=>x.z===9840)).toBe(false);
 expect(t.finderList()).toContain('level 28 · 2 spawns');expect(t.finderList()).toContain('data-finder-go="2470,3440"');
 expect(t.failReason('fail')).toBe('failed');
 expect(t.failReason('fail TickStallError: tick stream stalled: no new game tick for 15000ms')).toBe('tick stream stalled');
 expect(t.failReason('fail fleet-trade 17-a-b-bones reconcile 0/94: Error: transfer requires reconciliation')).toBe('fleet-trade: transfer requires reconciliation');
 expect(t.failReason('fail mode=giant ok=false creditedKills=16 banked={"bigBones":0}')).toBe('giant: run ended, not ok');
 expect(t.failReason('fail {"ok":false,"phase":"settled","targetMet":false,"banked":true')).toBe('target not met');
 // Two accounts on one tile share one marker.
 S.bots.push({name:'Delta',inWorld:false,pos:{x:2480,z:3440,level:0},lastRes:{at:Date.now(),ok:false,text:'fail TickStallError: tick stream stalled'}});
 const spot=t.overlayMessage().tiles.filter((x:any)=>x.colour==='#ff9900');
 expect(spot).toEqual([{x:2480,z:3440,l:0,colour:'#ff9900',fill:true,label:'2 accounts: travel to Ardougne failed · tick stream stalled'}]);
});
test('Inventory Tags: food, potions, teleports and runes get their group class; the switch turns them off',()=>{
 const code=shell.slice(shell.indexOf('  // Inventory Tags (RuneLite'),shell.indexOf("  // Equipment Stats (the game's"));
 const hl:any={invTags:true};
 const invTag=new Function('hl','itemStats',`${code};return invTag;`)(hl,{Shark:'heals 20','Jug of wine':'Attack -2 · heals 11','Strength potion(3)':'Strength +3 + 10%'});
 expect(['Shark','Jug of wine','Strength potion(3)','Amulet of glory(4)','Enchanted lyre','Varrock teleport','Fire rune','Coins'].map(n=>invTag({name:n,count:1})))
  .toEqual([' tag-food',' tag-food',' tag-potion',' tag-tele',' tag-tele',' tag-tele',' tag-rune','']);
 expect(invTag({name:'Skills necklace',count:1})).toBe('');expect(invTag({name:'Combat bracelet',count:1})).toBe('');
 hl.invTags=false;expect(invTag({name:'Shark'})).toBe('');expect(invTag(null)).toBe('');
});
test('GE item sources: a row opens its sources, and a source with places has Show on map',()=>{
 const code=shell.slice(shell.indexOf('  function gePanel(){'),shell.indexOf('  // Pull requests plugin'));
 const state:any={bots:[],economy:{supplies:[{id:1,name:'Coal',ask:150}]}};
 const run=new Function('S','window','E','nf','icon','loadItemSources','data',`const geTele=()=>'';let geQuery='',geAll=true,geLimit=80,geOpen='1',geOpenName='Coal',sourcePin=null,itemSourcesData=data,itemSourcesPending=data===null,itemSourcesError='';const age=()=>'';${code};return gePanel();`);
 const html=run(state,{atlasOperator:()=>false},String,String,()=>'<i/>',()=>{},{1:[['gather','Mining 30: Coal rock',[3000,3000,0,3001,3001,0]],['drop','Drop: Giant (level 28) · always',[]]]});
 expect(html).toContain('class="ge-row ge-open" data-ge-src="1" data-ge-name="Coal"');
 expect(html).toContain('<span class="ge-label">Mining 30: Coal rock</span><button class="xp-reset" data-src-pin="0" title="2 places">Show on map</button>');
 expect(html).not.toContain('data-src-pin="1"');
 expect(run(state,{atlasOperator:()=>false},String,String,()=>'<i/>',()=>{},null)).toContain('Loading sources');
 expect(run(state,{atlasOperator:()=>false},String,String,()=>'<i/>',()=>{},{})).toContain('No source on record');
 expect(run(state,{atlasOperator:()=>false},String,String,()=>'<i/>',()=>{},{2:[]})).toContain('No source on record');
});

function marketPanelHarness(supplies:any[]){
 const market=shell.slice(shell.indexOf("  let geQuery='',geOpen=null"),shell.indexOf('  // Pull requests plugin'));
 const input=shell.split('\n').find(line=>line.startsWith("  body.addEventListener('input',e=>{if(e.target.id==='ge-search')"))!;
 const clickStart=shell.indexOf("  body.addEventListener('click',e=>{const bp="),clickEnd=shell.indexOf("  body.addEventListener('click',e=>{const mk=",clickStart);
 const toggleStart=shell.indexOf("if(e.target.closest('[data-ge-all]'))"),toggleEnd=shell.indexOf("const hm=e.target.closest('[data-hs-mode]')",toggleStart);
 const handlers:any={},document:any={activeElement:null},focused:string[]=[],nodes:any={};
 const node=(selector:string)=>nodes[selector]??={innerHTML:'',focus:()=>{focused.push(selector);document.activeElement={selector};}};
 const results={contains:(el:any)=>!!el?.inside,querySelector:node};
 const body={querySelector:()=>results,addEventListener:(type:string,fn:any)=>{handlers[type]=fn;}};
 const api=new Function('S','window','E','nf','icon','age','body','document','put',`${market}\n${input}\n${shell.slice(clickStart,clickEnd)}\nconst toggle=e=>{${shell.slice(toggleStart,toggleEnd)}};return {geResults,refreshGe,toggle};`)
  ({bots:[],economy:{pricesAt:1,supplies}},{atlasOperator:()=>false},String,String,()=>'',()=> '1m',body,document,(el:any,html:string)=>{if(el.innerHTML!==html){el.innerHTML=html;document.activeElement=null;}});
 const event=(selector:string,data:any={})=>({target:{closest:(query:string)=>query===selector?{dataset:data}:null}});
 return {...api,focused,document,node,more:()=>handlers.click(event('[data-ge-more]')),sort:(value:string)=>handlers.click(event('[data-ge-sort]',{geSort:value})),search:(value:string)=>handlers.input({target:{id:'ge-search',value}}),all:()=>api.toggle(event('[data-ge-all]'))};
}

test('GE exposes every matching item and resets its visible batch for search, sort and offers',()=>{
 const supplies=Array.from({length:82},(_,i)=>({id:i+1,name:'Item '+String(i+1).padStart(2,'0'),ask:100,bid:50,vwap:90,stock:100-i}));
 supplies.push({id:100,name:'Unlisted',ask:null,bid:null,vwap:0,stock:0} as any);
 const panel=marketPanelHarness(supplies),count=()=>[...panel.geResults()[1].matchAll(/data-ge-src=/g)].length;
 expect(panel.geResults()[0]).toContain('Showing 80 of 82 items');expect(count()).toBe(80);expect(panel.geResults()[1]).toContain('data-ge-more');
 panel.more();expect(count()).toBe(82);expect(panel.geResults()[0]).toContain('Showing 82 of 82 items');expect(panel.geResults()[1]).not.toContain('data-ge-more');
 panel.search('Item ');expect(count()).toBe(80);panel.more();expect(count()).toBe(82);
 panel.sort('flip');expect(count()).toBe(80);panel.more();expect(count()).toBe(82);
 panel.sort('stock');panel.more();panel.all();expect(count()).toBe(80);expect(panel.geResults()[0]).toContain('Showing 80 of 82 items');
 panel.search('Unlisted');expect(count()).toBe(1);expect(panel.geResults()[0]).toContain('Showing 1 of 1 items');
});

// The game gives the four hides one name ("Dragonhide"), the four leathers another and every unfinished potion a third;
// the item id tells them apart, as it does for "Herb".
test('GE names each hide, leather and unfinished potion that shares a game name',()=>{
 const rows=[[1753,'Dragonhide'],[1751,'Dragonhide'],[1749,'Dragonhide'],[1747,'Dragonhide'],[1745,'Dragon leather'],[2509,'Dragon leather'],[91,'Unfinished potion'],[3004,'Unfinished potion'],[199,'Herb']];
 const panel=marketPanelHarness(rows.map(([id,name])=>({id,name,ask:10,bid:5,vwap:8,stock:1})));
 const html=panel.geResults()[1];
 for(const name of ['Green dragonhide','Blue dragonhide','Red dragonhide','Black dragonhide','Green dragon leather','Black dragon leather','Guam potion (unf)','Snapdragon potion (unf)','Herb (guam)'])expect(html).toContain('>'+name+'<');
 panel.search('red dragonhide');expect([...panel.geResults()[1].matchAll(/data-ge-src=/g)].length).toBe(1);
});

test('GE preserves sort and offer-toggle keyboard focus when its head is replaced',()=>{
 const panel=marketPanelHarness([{id:1,name:'Coal',ask:100,bid:50,vwap:90,stock:10},{id:2,name:'Unlisted',stock:0}]);
 panel.document.activeElement={inside:true,dataset:{geSort:'flip'},matches:(query:string)=>query==='[data-ge-sort]'};
 panel.sort('flip');expect(panel.focused.at(-1)).toBe('[data-ge-sort="flip"]');
 panel.document.activeElement={inside:true,dataset:{geSort:'flip'},matches:(query:string)=>query==='[data-ge-sort]'};
 panel.node('.ge-head').innerHTML='old price age';panel.refreshGe();expect(panel.focused).toHaveLength(2);expect(panel.focused.at(-1)).toBe('[data-ge-sort="flip"]');
 panel.document.activeElement={inside:true,dataset:{},matches:(query:string)=>query==='[data-ge-all]'};
 panel.all();expect(panel.focused.at(-1)).toBe('[data-ge-all]');
});
test('skill guide: the best action now with its count to the next level, and the next unlocks',()=>{
 const code=shell.slice(shell.indexOf("  // Skill guide (RuneLite's Skill Calculator"),shell.indexOf('  function calcBox(b,row){'));
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const acts={woodcutting:[['Logs',1,625,[],['Logs']],['Oak logs',15,937.5,[],['Oak logs']],['Willow logs',30,1687.5,[],['Willow logs']],['Maple logs',45,2500,[],['Maple logs']],['Yew logs',60,4375,[],['Yew logs']]]};
 const t=new Function('window','nf',`let skillActions=${JSON.stringify(acts)};${code};return {skillGuide,guideText};`)({atlasXp:X},String);
 const xp=X.xpForLevel(31),left=X.xpForLevel(32)-xp,g=t.skillGuide('Woodcutting',xp);
 expect(g).toEqual({best:{name:'Willow logs',count:Math.ceil(left/1687.5),item:'Willow logs'},next:[{name:'Maple logs',level:45},{name:'Yew logs',level:60}]});
 expect(t.guideText(g)).toBe(' · '+Math.ceil(left/1687.5)+' × Willow logs to level · next: Maple logs at 45');
 expect(t.skillGuide('Cooking',xp)).toBe(null);
});
test('idle markers and the closest teleport',()=>{
 const code=shell.slice(shell.indexOf('  // Highlights in the 3D view'),shell.indexOf("  // Respawn timers (RuneLite's Mining"));
 let now=1_000_000;const b:any={name:'Alpha',inWorld:true,pos:{x:3200,z:3200,level:0},action:'idle'};
 const S:any={economy:{itemValues:{}},bots:[b]};
 const env:any={S,D:{rival:new Set()},account:()=>b,asset:(n:string)=>n,fetch:()=>new Promise(()=>{}),localStorage:{getItem:()=>null,setItem:()=>{}},window:{},
  wildLevel:()=>0,pvpState:()=>null,recap:{state:'none'},respawnRows:()=>[],VIEWER:{state:'loading'},$:()=>null,nf:String,E:String,location:{origin:''},resources:null,safeName:String,miniView:{cx:3200,cz:3200,PX:4},Date:{now:()=>now}};
 const t=new Function(...Object.keys(env),`${code};return {overlayMessage,trackTrails,nearestTeleport,setIcons:(i)=>{mapIcons=i;}};`)(...Object.values(env));
 t.trackTrails();now+=170_000;t.trackTrails();
 expect(t.overlayMessage().tiles.filter((x:any)=>x.colour==='#ffff00')).toEqual([]);
 now+=20_000;t.trackTrails();
 expect(t.overlayMessage().tiles).toContainEqual({x:3200,z:3200,l:0,colour:'#ffff00',label:'Alpha: idle 3m'});
 // A step or a non-idle action starts the clock again.
 b.pos={x:3201,z:3200,level:0};t.trackTrails();expect(t.overlayMessage().tiles.some((x:any)=>x.colour==='#ffff00')).toBe(false);
 t.setIcons([[3213,3424,0,'t','Varrock teleport'],[3221,3218,0,'t','Lumbridge teleport'],[3222,3218,1,'t','Upstairs'],[3200,3205,0,'a','Shortcut']]);
 expect(t.nearestTeleport([{x:3200,z:3200,l:0}])).toEqual({label:'Lumbridge teleport',d:21});
 expect(t.nearestTeleport([{x:3200,z:9600,l:0}])).toBe(null);
 // Farther than 80 tiles: no hint.
 expect(t.nearestTeleport([{x:3000,z:3000,l:0}])).toBe(null);
});
test('minimap right-click: only the names of players look up, not floor items or markers',()=>{
 const line=shell.split('\n').find(l=>l.includes('const playerNames=()=>'))!;
 const playerNames=new Function('S',`${line};return playerNames;`)({roster:[['Goondelf',1,2,0]],bots:[{name:'Alpha'}]});
 const names=playerNames();
 expect(['goondelf','alpha'].every(n=>names.has(n))).toBe(true);
 expect(names.has('floor item')).toBe(false);expect(names.has('death tile')).toBe(false);
});
test('items kept on death: in the Wilderness the 3 kept items are green, other items of value red, worn items counted first',()=>{
 const code=shell.slice(shell.indexOf("  // Items kept on death (RuneLite's"),shell.indexOf('  function itemCell(item,i,extra'));
 const S:any={economy:{itemValues:{'Rune scimitar':15000,'Shark':800,'Coins':1}}};
 const b:any={inWorld:true,pos:{x:3100,z:3600},equipment:[{name:'Rune scimitar',count:1}],inventory:[{name:'Shark',count:1},{name:'Shark',count:1},{name:'Shark',count:1},{name:'Bones',count:1}]};
 const env:any={S,...pricing(S),wildLevel:()=>5,pvpState:()=>({kept:[{name:'Rune scimitar'},{name:'Shark'},{name:'Shark'}]})};
 const t=new Function(...Object.keys(env),`${code};return {deathMarks,deathCls};`)(...Object.values(env));
 const m=t.deathMarks(b);
 expect(t.deathCls(m,b.equipment[0])).toBe(' death-kept');
 expect(b.inventory.map((i:any)=>t.deathCls(m,i))).toEqual([' death-kept',' death-kept',' death-lost','']);
 expect(new Function('S','wildLevel','pvpState',`${code};return deathMarks;`)(S,()=>0,()=>null)(b)).toBe(null);
 // A stack keeps only the counted units: 3 of 100,000 coins is part kept, and a second stack keeps nothing.
 const coins:any={inWorld:true,pos:{x:3100,z:3600},equipment:[],inventory:[{name:'Coins',count:100000},{name:'Coins',count:5}]};
 const c=new Function('S','wildLevel','pvpState','price','priceKey',`${code};return {deathMarks,deathCls};`)(S,()=>5,()=>({kept:[{name:'Coins'},{name:'Coins'},{name:'Coins'}]}),pricing(S).price,pricing(S).priceKey);
 const cm=c.deathMarks(coins);
 expect(coins.inventory.map((i:any)=>c.deathCls(cm,i))).toEqual([' death-part',' death-lost']);
});
test('best training spot: the best rock the account can mine now, and the nearest one on its floor',()=>{
 const code=shell.slice(shell.indexOf('  // Best training spot (Skill Calculator)'),shell.indexOf('  const guideText=g=>'));
 const acts={mining:[['Copper ore',1,437.5,[],['Copper ore']],['Iron ore',15,875,[],['Iron ore']],['Coal',30,1250,[],['Coal']]]};
 const resources={kinds:{1:{name:'Copper rock'},2:{name:'Iron rock'},3:{name:'Coal rock'}},tiles:[[3000,3000,0,1],[3010,3000,0,2],[3050,3000,0,2],[3011,3000,1,2],[3020,3000,0,3]]};
 const resourceOf=(i:string)=>/ ore$/i.test(i)?i.replace(/ ore$/i,'')+' rock':/^coal$/i.test(i)?'Coal rock':null;
 const t=new Function('resources','skillActions','resourceOf','calcSkill','E','nf','sourcePin',`${code};return {bestSpot,bestSpotLine};`)(resources,acts,resourceOf,'Mining',String,String,null);
 const b={pos:{x:3000,z:3000,level:0}};
 expect(t.bestSpot(b,'Mining',20)).toMatchObject({name:'Iron rock',level:15,near:{x:3010,z:3000,l:0,d:10}});
 expect(t.bestSpot(b,'Mining',20).tiles.length).toBe(3);
 expect(t.bestSpot(b,'Mining',35).name).toBe('Coal rock');
 // An action named after its rock, or named for an output item, finds its rock too.
 const acts2={mining:[['Copper ore',1,437.5,[],['Copper ore']],['Limestone rock',10,662.5,[],[]],['Gem rock',12,500,[],['Uncut gem']]]};
 const res2={kinds:{1:{name:'Copper rock'},4:{name:'Limestone rock'}},tiles:[[3000,3000,0,1],[3005,3000,0,4]]};
 const t2=new Function('resources','skillActions','resourceOf','calcSkill','E','nf','sourcePin',`${code};return {bestSpot};`)(res2,acts2,resourceOf,'Mining',String,String,null);
 expect(t2.bestSpot(b,'Mining',12)).toMatchObject({name:'Limestone rock',level:10,near:{x:3005,d:5}});
 expect(t.bestSpot(b,'Fishing',35)).toBe(null);
 expect(t.bestSpotLine(b,20)).toContain('Best now: <b>Iron rock</b> (level 15) · nearest 10 tiles');
});
test('Combat preview: the max hit now, from the attack style and the Strength prayer that is on',()=>{
 const code=shell.slice(shell.indexOf("  // Equipment Stats (the game's"),shell.indexOf("  // Items kept on death (RuneLite's"));
 const t=new Function('asset','fetch','E','window',`${code};return {combatPreviewLines,equipStats,set:(i,s)=>{itemBonusData=i;spellbookData=s;}};`)((n:string)=>n,()=>new Promise(()=>{}),String,{});
 t.set({'Rune scimitar':[7,45,-2,0,0,0,1,0,0,0,44,0,0],'Amulet of strength':[0,0,0,0,0,0,0,0,0,0,10,0,0]},{spells:[],staffs:{}});
 const styles=[{index:0,type:'Accurate'},{index:1,type:'Aggressive'},{index:2,type:'Controlled'}];
 const prayers=(on:number[])=>Array.from({length:15},(_,i)=>on.includes(i));
 const account=(context:any)=>({skills:[{name:'Strength',level:99,currentLevel:99}],equipment:[{slot:3,name:'Rune scimitar'},{slot:2,name:'Amulet of strength'}],progressionContext:context});
 // Strength 99, bonus 54. Aggressive +3 with Ultimate Strength (115%): floor(((113 + 8 + 3) × 118 + 320) / 640) = 23.
 expect(t.combatPreviewLines(account({style:{currentStyle:1,styles},prayers:prayers([10])}))[0]).toStartWith('Melee 23 · aggressive +3 · Ultimate Strength 115%');
 // The first Strength prayer that is on counts: Burst of Strength (105%) before Ultimate Strength.
 expect(t.combatPreviewLines(account({style:{currentStyle:1,styles},prayers:prayers([1,10])}))[0]).toContain('Burst of Strength 105%');
 // Controlled +1, no prayer on: floor(((99 + 8 + 1) × 118 + 320) / 640) = 20.
 expect(t.combatPreviewLines(account({style:{currentStyle:2,styles},prayers:prayers([])}))[0]).toStartWith('Melee 20 · controlled +1');
 // A missing prayer list is said, not guessed.
 expect(t.combatPreviewLines(account({style:{currentStyle:0,styles}}))[0]).toStartWith('Melee 20 · accurate · prayers not reported');
 // No reported style: no melee line. Unobserved equipment: no lines.
 expect(t.combatPreviewLines(account({}))).toEqual([]);
 expect(t.combatPreviewLines({equipment:[],equipmentObserved:false})).toEqual([]);
 expect(t.equipStats(account({style:{currentStyle:1,styles},prayers:prayers([10])}))).toContain('Melee 23 · aggressive +3');
});

test('inMulti is false until the multi-way lines load, then counts the lines east of the point',()=>{
 const line=shell.split('\n').find(l=>l.trimStart().startsWith('const inMulti='))!;
 const make=(multiLines:unknown)=>new Function('multiLines',`${line};return inMulti;`)(multiLines) as (p:unknown)=>boolean;
 const at={x:3100,z:3600,level:0};
 // The page starts with `multiLines=null`; the HUD asks before the data file arrives.
 expect(make(null)(at)).toBe(false);
 expect(make([])(at)).toBe(false);
 expect(make([[3200,3500,3200,3700,0]])(null)).toBe(false);
 // One vertical line east of the point, on its level and across its z: an odd count is inside.
 expect(make([[3200,3500,3200,3700,0]])(at)).toBe(true);
 expect(make([[3200,3500,3200,3700,0]])({...at,x:3300})).toBe(false);
 expect(make([[3200,3500,3200,3700,1]])(at)).toBe(false);
});

test('Equipment Stats: worn bonuses, the server max hit, and teleport casts from the pack',()=>{
 const code=shell.slice(shell.indexOf("  // Equipment Stats (the game's"),shell.indexOf("  // Items kept on death (RuneLite's"));
 const t=new Function('asset','fetch','E','window',`${code};return {wornBonuses,maxHit,equipStats,teleCasts,set:(i,s)=>{itemBonusData=i;spellbookData=s;}};`)((n:string)=>n,()=>new Promise(()=>{}),String,{});
 t.set({'Rune scimitar':[7,45,-2,0,0,0,1,0,0,0,44,0,0],'Amulet of strength':[0,0,0,0,0,0,0,0,0,0,10,0,0]},
  {spells:[['Varrock teleport',25,[['Fire rune',1],['Air rune',3],['Law rune',1]]],['Falador teleport',37,[['Water rune',1],['Air rune',3],['Law rune',1]]]],staffs:{'Fire rune':['Staff of fire']}});
 const b:any={skills:[{name:'Strength',level:99,currentLevel:99},{name:'Magic',level:30}],equipment:[{slot:3,name:'Rune scimitar'},{slot:2,name:'Amulet of strength'}],
  inventory:[{name:'Air rune',count:30},{name:'Law rune',count:4},{name:'Fire rune',count:2},{name:'Water rune',count:9}]};
 expect(t.wornBonuses(b)).toEqual([7,45,-2,0,0,0,1,0,0,0,54,0,0]);
 // Unobserved equipment is unknown, not empty: no panel.
 expect(t.wornBonuses({equipment:[],equipmentObserved:false})).toBe(null);expect(t.equipStats({equipment:[],equipmentObserved:false})).toBe('');
 // The server's formula: floor(((99 + 8 + style) × (54 + 64) + 320) / 640).
 expect([t.maxHit(99,54,0),t.maxHit(99,54,3),t.maxHit(99,0,3)]).toEqual([20,20,11]);
 // With the +15% prayer: floor(99 × 115 / 100) = 113, so floor(((113 + 8 + 3) × 118 + 320) / 640) = 23.
 expect(t.maxHit(99,54,3,115)).toBe(23);
 const html=t.equipStats(b);expect(html).toContain('<i title="Slash">+45</i>');expect(html).toContain('Str +54');expect(html).toContain('Melee 20 · prayer 23');expect(html).not.toContain('20–20');
 // Varrock: min(2 fire, 30/3 air, 4 law) = 2; Falador: 4 law, Magic 30 is below 37.
 expect(t.teleCasts(b)).toEqual([{name:'Varrock teleport',lv:25,casts:2,can:true},{name:'Falador teleport',lv:37,casts:4,can:false}]);
 // A wielded Staff of fire gives fire runes without limit.
 b.equipment[0]={slot:3,name:'Staff of fire'};expect(t.teleCasts(b)[0].casts).toBe(4);
 // The magic max hit: the best combat spell for the current Magic level, runes and worn staff.
 const t2=new Function('asset','fetch','E','window',`${code};return {bestSpell,equipStats,set:(i,s)=>{itemBonusData=i;spellbookData=s;}};`)((n:string)=>n,()=>new Promise(()=>{}),String,{});
 t2.set({'Staff of fire':[0,0,0,10,0,0,0,0,10,0,0,0,0]},{spells:[],staffs:{'Fire rune':['Staff of fire']},combat:[['Fire Strike',13,8,[['Mind rune',1],['Fire rune',3],['Air rune',2]],null],['Fire Bolt',35,12,[['Chaos rune',1],['Fire rune',4],['Air rune',3]],null],['Iban Blast',50,25,[['Death rune',1],['Fire rune',5]],"Iban's staff"],['Fire Blast',59,16,[['Death rune',1],['Fire rune',5],['Air rune',4]],null]]});
 const mage:any={skills:[{name:'Magic',level:55,currentLevel:55}],equipment:[{slot:3,name:'Staff of fire'}],inventory:[{name:'Air rune',count:30},{name:'Chaos rune',count:6},{name:'Mind rune',count:50},{name:'Death rune',count:20}]};
 // Fire Blast needs 59; Iban Blast needs Iban's staff; Fire Bolt: 6 chaos, 30/3 air, fire from the staff = 6.
 expect(t2.bestSpell(mage)).toEqual({name:'Fire Bolt',max:12,casts:6,charge:false,xp:0});
 expect(t2.equipStats(mage)).toContain('Magic Fire Bolt 12 ×6');
 // Against the shipped spellbook: the pure-iban loadout (Magic 50, Staff of iban, death and fire runes, no air) casts Iban Blast.
 const book=JSON.parse(readFileSync(new URL('./client-assets/spellbook.json',import.meta.url),'utf8'));
 t2.set({},book);
 expect(t2.bestSpell({skills:[{name:'Magic',level:50}],equipment:[{slot:3,name:'Staff of iban'}],inventory:[{name:'Death rune',count:30},{name:'Fire rune',count:100}]})).toEqual({name:'Iban Blast',max:25,casts:20,charge:false,xp:750});
 // God Spell with Magic >= 80 and Charge runes reports charged max hit 30.
 t2.set({'Staff of zamorak':[0,0,0,10,0,0,0,0,10,0,0,0,0]},book);
 const god={skills:[{name:'Magic',level:80}],equipment:[{slot:3,name:'Staff of zamorak'}],inventory:[{name:'Blood rune',count:10},{name:'Fire rune',count:20},{name:'Air rune',count:10}]};
 expect(t2.bestSpell(god)).toMatchObject({name:'Flames of Zamorak',max:20,casts:5,charge:true});
 expect(t2.equipStats(god)).toContain('Magic Flames of Zamorak 20 (30 charged) ×5');
 // Without the staff, no spell: Fire Blast needs 59 and the elemental spells need air runes.
 expect(t2.bestSpell({skills:[{name:'Magic',level:50}],equipment:[],inventory:[{name:'Death rune',count:30},{name:'Fire rune',count:100}]})).toBe(null);
});
test('equipment identity reaches max hits and training estimates without choosing an ambiguous name',()=>{
 const equipment=shell.slice(shell.indexOf("  // Equipment Stats (the game's"),shell.indexOf("  // Items kept on death (RuneLite's"));
 const combat=shell.slice(shell.indexOf("  // Melee hit chance (RuneLite's opponent information"),shell.indexOf('  function finderList(){'));
 const data:any={
  'item-bonuses.json':JSON.parse(readFileSync(new URL('./client-assets/item-bonuses.json',import.meta.url),'utf8')),
  'weapon-speed.json':JSON.parse(readFileSync(new URL('./client-assets/weapon-speed.json',import.meta.url),'utf8')),
  'spellbook.json':{spells:[],staffs:{},combat:[]},
  'npc-defence.json':{'Moss giant':[[42,30,1,0,0,0,0,0,30,30,33,31,2,60,1000,60]]},'npc-loot.json':{},
 };
 const sync=(v:any)=>({then(f:any){return sync(f(v));}});
 const b:any={skills:[{name:'Strength',level:99},{name:'Attack',level:60},{name:'Ranged',level:60},{name:'Magic',level:1}],
  equipment:[{id:746,name:'Black dagger',slot:3}],inventory:[]};
 const env:any={asset:(n:string)=>n,fetch:(n:string)=>sync({ok:true,json:()=>data[n]??{}}),E:String,account:()=>b,price:()=>null,nf:String,S:{world:{tickMs:400}},window:{}};
 const t=new Function(...Object.keys(env),`${equipment}${combat};return {equipmentValue,wornBonuses,equipStats,hourRates};`)(...Object.values(env));
 const quest=t.hourRates('Moss giant');
 expect(t.wornBonuses(b)[10]).toBe(0);expect(t.equipStats(b)).toContain('Melee 11 · prayer');expect(quest.max).toBe(11);
 b.equipment=[{id:1217,name:'Black dagger',slot:3}];
 const ordinary=t.hourRates('Moss giant');
 expect(t.wornBonuses(b)[10]).toBe(7);expect(t.equipStats(b)).toContain('Melee 12 · prayer');expect(ordinary.max).toBe(12);expect(ordinary.lo).toBeGreaterThan(quest.lo);
 // A projected item's base ID is authoritative over the raw ID and the display name.
 b.equipment=[{id:746,baseId:1217,name:'Black dagger',slot:3}];expect(t.wornBonuses(b)[10]).toBe(7);
 for(const [id,range,defence] of [[1135,15,40],[2499,20,45],[2501,25,50],[2503,30,55]]){
  b.equipment=[{id:1217,name:'Black dagger',slot:3},{id,name:'Dragonhide body',slot:4}];
  const bonuses=t.wornBonuses(b);expect(bonuses[4]).toBe(range);expect(bonuses[5]).toBe(defence);
 }
 b.equipment=[{name:'Black dagger',slot:3}];expect(t.wornBonuses(b)).toBeNull();expect(t.equipStats(b)).toBe('');expect(t.hourRates('Moss giant')).toBeNull();
 b.equipment=[{id:999999,name:'Rune scimitar',slot:3}];expect(t.wornBonuses(b)).toBeNull();
 b.equipment=[{name:'Rune scimitar',slot:3}];expect(t.wornBonuses(b)[10]).toBe(44);expect(t.hourRates('Moss giant').speed).toBe(4);
 expect(t.equipmentValue({100:4,101:7},{id:100,name:'Same blade'})).toBe(4);
 expect(t.equipmentValue({100:4,101:7},{id:101,name:'Same blade'})).toBe(7);
 expect(t.equipmentValue({100:4,101:7},{name:'Same blade'})).toBeNull();
 // The hour model uses its exact weapon speed ahead of any name alias.
 data['weapon-speed.json']['Black dagger']=9;b.equipment=[{id:1217,name:'Black dagger',slot:3}];expect(t.hourRates('Moss giant').speed).toBe(4);
});
test('logout line: the session length, the most XP gained and the top loot with its value',()=>{
 const code=shell.slice(shell.indexOf('  const worldSeen=new Map(),rankSeen=new Map();'),shell.indexOf('  function levelUps(){'));
 const chat:any[]=[],b:any={name:'Alpha',inWorld:true,uptime:600_000,skills:[{name:'Woodcutting',xp:1000},{name:'Firemaking',xp:50}],flow:{loot:[]}};
 const env:any={S:{bots:[b],boards:[],economy:{itemValues:{'Yew logs':200}}},chat,renderChat:()=>{},safeName:String,nf:(n:number)=>n.toLocaleString('en-GB'),gp:(n:number)=>String(n),dur:(ms:number)=>Math.round(ms/60000)+'m'};
 const moments=new Function(...Object.keys(env),'price',`${code};return moments;`)(...Object.values(env),pricing(env.S).price);
 moments();
 b.uptime=4_200_000;b.skills=[{name:'Woodcutting',xp:46000},{name:'Firemaking',xp:150}];b.flow={loot:[{name:'Yew logs',count:412},{name:'Logs',count:3}]};moments();
 b.inWorld=false;b.flow=null;moments();
 expect(chat.map(c=>c.text)).toEqual(['Alpha has logged out after 70m: +45,000 Woodcutting XP, 412 Yew logs, ≈ 82400 gp of loot + 1 unpriced.']);
});
// The published uptime runs from the worker's start, which can come long before its login, and it can be 10 minutes old;
// a login the page saw gives the true length.
test('logout line: a login the page saw sets the session length, not the published uptime',()=>{
 const code=shell.slice(shell.indexOf('  const worldSeen=new Map(),rankSeen=new Map();'),shell.indexOf('  function levelUps(){'));
 let clock=1_000_000;
 const chat:any[]=[],b:any={name:'Beta',inWorld:false,uptime:767_000,skills:[],flow:{loot:[]}};
 const env:any={S:{bots:[b],boards:[],economy:{itemValues:{}}},chat,renderChat:()=>{},safeName:String,nf:String,gp:String,dur:(ms:number)=>Math.round(ms/1000)+'s',Date:{now:()=>clock}};
 const moments=new Function(...Object.keys(env),'price',`${code};return moments;`)(...Object.values(env),pricing(env.S).price);
 moments();
 b.inWorld=true;moments();
 clock+=45_000;b.inWorld=false;moments();
 expect(chat.map(c=>c.text)).toEqual(['Beta has logged in.','Beta has logged out after 45s.']);
});
test('rank lines: a move of the same account, and another account taking the best rank, never "up from" another account',()=>{
 const code=shell.slice(shell.indexOf('  const worldSeen=new Map(),rankSeen=new Map();'),shell.indexOf('  function levelUps(){'));
 const chat:any[]=[],S:any={bots:[],boards:[{board:'Overall',best:{name:'Alpha',rank:1619}}]};
 const moments=new Function('S','chat','renderChat','safeName','nf','gp','dur',`${code};return moments;`)(S,chat,()=>{},String,String,String,String);
 moments();
 S.boards=[{board:'Overall',best:{name:'Alpha',rank:1500}}];moments();
 S.boards=[{board:'Overall',best:{name:'Beta',rank:616}}];moments();
 expect(chat.map(c=>c.text)).toEqual(['Alpha is now rank 1500 on Overall (up from 1619).','Beta now holds our best Overall rank: 616.']);
});
test('item identification: unidentified herbs by id, potions by type; other items have no label',()=>{
 const start=shell.indexOf("  // Item identification (RuneLite's"),code=shell.slice(start,shell.indexOf('  const idTag=',start));
 const hl:any={itemIds:true};
 const idLabel=new Function('hl',`${code};return idLabel;`)(hl);
 expect([{name:'Herb',id:207},{name:'Herb',id:199},{name:'Herb',id:1},{name:'Strength potion(3)'},{name:'Super attack(4)'},{name:'Prayer potion(1)'},{name:'Superantipoison(2)'},{name:'Ranging potion(4)'},{name:'Amulet of glory(4)'},{name:'Shark'}].map(i=>idLabel(i)))
  .toEqual(['Ran','Gua','','Str','SAtt','Pra','SAP','Rng','','']);
 hl.itemIds=false;expect(idLabel({name:'Herb',id:207})).toBe('');
});
test('GE price change: no change before a base snapshot is 20 hours old, then the change from it; snapshots rotate daily',()=>{
 const start=shell.indexOf('  // GE price change:'),code=shell.slice(start,shell.indexOf("  let geQuery=",start));
 const store:Record<string,string>={},ls={getItem:(k:string)=>store[k]??null,setItem:(k:string,v:string)=>{store[k]=v;}};
 const geTrend=new Function('localStorage',`${code};return geTrend;`)(ls);
 const H=3_600_000;
 // A refresh before the market is fetched (no price) saves nothing.
 expect(geTrend([],0).change.size).toBe(0);expect(store['atlas-ge-prices']).toBeUndefined();
 expect(geTrend([{id:1,ask:100}],0).change.size).toBe(0);
 // An empty refresh later does not replace the history.
 geTrend([],1*H);expect(JSON.parse(store['atlas-ge-prices']).next.p['1']).toBe(100);
 // Before 24 hours there is no base yet.
 expect(geTrend([{id:1,ask:105}],10*H).change.size).toBe(0);
 // At 24 hours the first snapshot becomes the base (24 hours old): +10%.
 expect(geTrend([{id:1,ask:110}],24*H).change.get('1')).toBe(10);
 // The base stays until the next snapshot is 24 hours old.
 const r=geTrend([{id:1,ask:150},{id:2,vwap:50}],46*H);
 expect(r.change.get('1')).toBe(50);expect(r.at).toBe(0);
 // Under 1% shows nothing.
 expect(geTrend([{id:1,ask:100.4}],46*H).change.has('1')).toBe(false);
});
test('player finder: online players by name, a hidden name never offered, the live position pinned',()=>{
 const code=shell.slice(shell.indexOf('  // Highlights in the 3D view'),shell.indexOf("  // Respawn timers (RuneLite's Mining"));
 const S:any={economy:{itemValues:{}},bots:[],roster:[['Goondelf',3078,3640,0,87],['Goonie',3000,3000,0,40],['Secret',3100,3100,0,99]]};
 const env:any={S,D:{rival:new Set()},account:()=>null,asset:(n:string)=>n,fetch:()=>new Promise(()=>{}),localStorage:{getItem:()=>null,setItem:()=>{}},window:{},
  wildLevel:()=>0,pvpState:()=>null,recap:{state:'none'},respawnRows:()=>[],VIEWER:{state:'loading'},$:()=>null,nf:String,E:String,location:{origin:''},resources:null,
  safeName:(n:string)=>n==='Secret'?'Hidden':n,miniView:{cx:3078,cz:3600,PX:4}};
 const t=new Function(...Object.keys(env),`${code};return {playerMatches,pinned,finderList,setPlayer:(p)=>{finderPlayer=p;},setQuery:(q)=>{finderQuery=q;},setSpawns:(n)=>{npcSpawns=n;}};`)(...Object.values(env));
 expect(t.playerMatches('goon').map((r:any)=>r[0])).toEqual(['Goondelf','Goonie']);
 expect(t.playerMatches('secret')).toEqual([]);
 t.setSpawns([]);t.setQuery('goon');expect(t.finderList()).toContain('data-finder-player="Goondelf"');
 t.setPlayer('goondelf');
 expect(t.pinned()).toEqual({label:'Goondelf (87)',tip:'Goondelf (combat 87)',tiles:[{x:3078,z:3640,l:0}]});
 expect(t.finderList()).toContain('combat 87 · 3078, 3640 · 40 tiles away');
 // The pin follows the roster; an absent player is not online.
 S.roster=[];expect(t.pinned()).toBe(null);expect(t.finderList()).toContain('not online');
 // A new query, a best-spot pin and a GE source pin each replace the target, so each drops the player pick.
 expect(shell).toContain('finderQuery=e.target.value.slice(0,40);finderPick=null;finderPlayer=null;');
 expect(shell).toContain('tiles:s.tiles};finderPick=null;finderPlayer=null;');
 expect(shell).toContain('tiles:flatTiles(src[2])};finderPick=null;finderPlayer=null;');
});
test('food: the healing items in the pack, most first',()=>{
 const code=shell.slice(shell.indexOf("  // The food items in an account's pack"),shell.indexOf('  function idleNotifier('));
 const foodOf=new Function('itemStats',`${code};return foodOf;`)({Shark:'heals 20',Lobster:'heals 12','Jug of wine':'Attack -2 · heals 11','Prayer potion(4)':'restores 7 + 25% Prayer'});
 expect(foodOf({inventory:[{name:'Shark',count:1},{name:'Lobster',count:1},{name:'Shark',count:1},{name:'Prayer potion(4)',count:1},{name:'Coins',count:500}]}))
  .toEqual({items:[{name:'Shark',count:2},{name:'Lobster',count:1}],total:3});
 // A healing effect after another effect counts too.
 expect(foodOf({inventory:[{name:'Jug of wine',count:1},{name:'Jug of wine',count:1}]}).total).toBe(2);
 expect(foodOf({inventory:[]}).total).toBe(0);
});
test('Inventory Setups: worn slots green, red or yellow against the kit, and the pack list against the kit',()=>{
 const code=shell.slice(shell.indexOf("  // Inventory Setups (RuneLite's) in the Equipment tab:"),shell.indexOf("  // Screenshot (RuneLite's Screenshot plugin)"));
 const t=new Function('localStorage','fetch','asset','E','icon','nf',`${code};return {setupSlot,setupPanel,set:(k,s)=>{pkKits=k;setupKit=s;}};`)({getItem:()=>null},()=>new Promise(()=>{}),(n:string)=>n,String,(n:string)=>`[${n}]`,String);
 t.set([{name:'tribrid',worn:{0:['Rune full helm',1,1163],13:['Rune arrow',300,892]},carried:[['Shark',18,385],['Blood rune',100,565]]}],'tribrid');
 const b={equipment:[{id:1163,slot:0,name:'Rune full helm',count:1},{id:892,slot:13,name:'Rune arrow',count:120},{id:1171,slot:5,name:'Wooden shield',count:1}],inventory:[{id:385,name:'Shark',count:1},{id:385,name:'Shark',count:1},{id:565,name:'Blood rune',count:100}]};
 expect(t.setupSlot(b,0,b.equipment[0]).cls).toBe(' setup-ok');
 expect(t.setupSlot(b,13,b.equipment[1])).toEqual({cls:' setup-miss',tip:' · kit wants Rune arrow × 300'});
 expect(t.setupSlot(b,5,b.equipment[2]).cls).toBe(' setup-extra');
 const html=t.setupPanel(b);
 expect(html).toContain('2 worn slots differ from the kit');
 expect(html).toContain('setup-row setup-short');expect(html).toContain('<span>2 / 18</span>');
 expect(html).toContain('setup-row setup-have');expect(html).toContain('<span>100 / 100</span>');
 // With an observed bank, each row gives the bank count; short when pack and bank together miss the kit.
 const withBank=t.setupPanel({...b,bank:[{id:385,name:'Shark',count:10}]});
 expect(withBank).toContain('2 / 18 <small class="setup-bank setup-bank-short">bank 10</small>');
 expect(withBank).toContain('100 / 100 <small class="setup-bank">bank 0</small>');
 // The restock line: 18 sharks less 2 in the pack and 10 in the bank leave 6.
 expect(withBank).toContain('Restock: 6 Shark');
 const rt=shell.split('\n').find(l=>l.includes('const rewardText=name=>'))!;
 const rewardText=new Function('nf',`let questRewardData={"Dragon Slayer":[2,[["Strength",466250],["Defence",466250]]],"Rune Mysteries Quest":[1,[]]};${rt};return rewardText;`)((n:number)=>n.toLocaleString('en-GB'));
 expect(rewardText('Dragon Slayer')).toBe('2 quest points · 466,250 Strength XP · 466,250 Defence XP');
 expect(rewardText('Rune Mysteries Quest')).toBe('1 quest point');expect(rewardText('Unknown')).toBe('');
 const rewardText2=new Function('nf',`let questRewardData={"Observatory Quest":[2,[["Crafting",56250]],[["Strength",21875],["Defence",21875]]]};${rt};return rewardText;`)((n:number)=>n.toLocaleString('en-GB'));
 expect(rewardText2('Observatory Quest')).toBe('2 quest points · 56,250 Crafting XP · one of: 21,875 Strength, 21,875 Defence XP');
});
test('map icons by requirement: true or false with the account level, null with no level',()=>{
 const line=shell.split('\n').find(l=>l.includes('const iconCan=(b,req)=>'))!;
 const iconCan=new Function(`${line};return iconCan;`)();
 const b={skills:[{name:'Agility',level:40},{name:'Magic',level:20}]};
 expect([iconCan(b,['agility',40]),iconCan(b,['agility',41]),iconCan(b,['magic',25]),iconCan(b,null),iconCan({},['agility',1]),iconCan(b,['mining',1])]).toEqual([true,false,false,null,null,null]);
 // A boost or a drain counts: the game checks the current level.
 expect(iconCan({skills:[{name:'Magic',level:22,currentLevel:25}]},['magic',25])).toBe(true);
 expect(iconCan({skills:[{name:'Magic',level:25,currentLevel:22}]},['magic',25])).toBe(false);
});
test('Screenshot: a level-up, a death or valuable loot of the watched account asks the viewer for a picture and keeps it',()=>{
 const code=shell.slice(shell.indexOf("  // Screenshot (RuneLite's Screenshot plugin)"),shell.indexOf('  // Tick efficiency (one box under Overall'));
 const posted:any[]=[];const b:any={name:'Alpha',flow:{loot:[{name:'Rune scimitar',count:1}]}};
 const env:any={localStorage:{getItem:()=>null,setItem:()=>{}},indexedDB:{open:()=>{throw new Error('none');}},VIEWER:{state:'ready'},$:()=>({contentWindow:{postMessage:(m:any)=>posted.push(m)}}),location:{origin:''},account:()=>b,S:{economy:{itemValues:{'Rune scimitar':15000,'Dragon chainbody':500000}}},gp:(n:number)=>String(n),selectedPlugin:'xp',window:{atlasOperator:()=>false},body:{}};
 const t=new Function(...Object.keys(env),'price','priceKey',`${code};return {shotFor,shotReply,lootShots,list:()=>shots};`)(...Object.values(env),pricing(env.S).price,pricing(env.S).priceKey);
 // A signed-out viewer takes no picture: it has no Activity plugin to see them.
 t.shotFor(b,'level','Level 70 Woodcutting');expect(posted.length).toBe(0);
 env.window.atlasOperator=()=>true;
 t.shotFor(b,'level','Level 70 Woodcutting');t.shotFor({name:'Other'},'death','Death');
 expect(posted.length).toBe(1);expect(posted[0].capture.id).toMatch(/^[a-z0-9]+$/);
 t.shotReply({id:posted[0].capture.id,url:'data:image/jpeg;base64,AAAA'});
 expect(t.list()).toMatchObject([{name:'Alpha',kind:'level',text:'Level 70 Woodcutting',url:'data:image/jpeg;base64,AAAA'}]);
 t.shotReply({id:'unknown',url:'data:image/jpeg;base64,BBBB'});expect(t.list().length).toBe(1);
 t.lootShots();b.flow={loot:[{name:'Rune scimitar',count:2},{name:'Dragon chainbody',count:1}]};t.lootShots();
 expect(posted.length).toBe(2);
});
test('wildernessWatchBox highlights rivals within attack range of our Wilderness accounts and counts overflow',()=>{
 const code=shell.slice(shell.indexOf('  // The public file has no wilderness list.'),shell.indexOf('  // A new snapshot rewrites the panel'));
 const wildHelpers=shell.slice(shell.indexOf('  const wildLevel='),shell.indexOf('  function pvpState('));
 // The public file has no wilderness list: the roster gives it, with our accounts marked and the rivals first.
 const fromRoster=new Function('S','E','nameButtons','placeOf',`${wildHelpers}${code};return wildernessWatchBox();`)({bots:[{name:'OurRoamer',inWorld:true,pos:{x:3060,z:3880,level:0},combat:100}],roster:[['ThreatPker',3070,3880,0,120],['OurRoamer',3060,3880,0,100],['Lumbridger',3222,3218,0,40]]},String,(ns:string[])=>ns.join(','),()=>'Lava Maze');
 expect(fromRoster).toContain('1 rival · 2 total');expect(fromRoster).toContain('can attack ours');expect(fromRoster).not.toContain('Lumbridger');
 expect(fromRoster.indexOf('ThreatPker')).toBeLessThan(fromRoster.indexOf('OurRoamer'));
 const make=(wilderness:any[],bots:any[])=>new Function('S','E','nameButtons','placeOf',`${wildHelpers}${code};return wildernessWatchBox();`)({wilderness,bots},String,(ns:string[])=>ns.join(','),()=>'Lava Maze');
 const bots=[{name:'OurRoamer',inWorld:true,pos:{x:3060,z:3880,level:0},combat:100}];
 const html=make([
  {name:'ThreatPker',fleet:false,x:3070,z:3880,plane:0,combat:120,wild:46,minCombat:74,maxCombat:126},
  {name:'SafeScout',fleet:false,x:3094,z:3536,plane:0,combat:30,wild:3,minCombat:27,maxCombat:33},
  {name:'OurRoamer',fleet:true,x:3060,z:3880,plane:0,combat:100,wild:46,minCombat:54,maxCombat:126},
 ],bots);
 expect(html).toContain('ThreatPker');expect(html).toContain('can attack ours');
 expect(html.split('can attack ours').length-1).toBe(1);
 expect(html).not.toContain('more in Wilderness');
 const overflow=Array.from({length:14},(_,i)=>({name:`Scout${i}`,fleet:false,x:3094,z:3536,plane:0,combat:10,wild:3,minCombat:7,maxCombat:13}));
 expect(make(overflow,bots)).toContain('+2 more in Wilderness');
 const multiLines=[[3064,3872,3064,3888,0],[3072,3872,3072,3888,0],[3064,3872,3072,3872,0],[3064,3888,3072,3888,0]];
 const withMulti=new Function('S','E','nameButtons','placeOf','multiLines',`${wildHelpers}${code};return wildernessWatchBox();`)({wilderness:[{name:'ThreatPker',fleet:false,x:3070,z:3880,plane:0,combat:120,wild:46,minCombat:74,maxCombat:126}],bots},String,(ns:string[])=>ns.join(','),()=>'Lava Maze',multiLines);
 expect(withMulti).toContain('wildy 46 · multi');
 // Attackable now shows kept-on-death items when equipment and inventory are both observed.
 const wpCode=shell.slice(shell.indexOf('  function worldPanel(){'),shell.indexOf('  function wildernessWatchBox()'));
 const wpHtml=new Function('S','E','safeName','nf','gp','ago','nameButtons','partyBox','wildernessWatchBox','respawnBox','highlightsBox','markersBox','finderBox','farmsBox','worldSpots','price','multiLines','window','document','mode','VIEWER',`${wildHelpers}${shell.slice(shell.indexOf('  function pvpState('),shell.indexOf('  // NPC aggression timer'))}${wpCode};return worldPanel();`)(
  {bots:[{name:'Ours1',inWorld:true,combat:70,pos:{x:3066,z:3880,level:0},equipment:[{name:'Rune scimitar',count:1}],inventory:[{name:'Shark',count:1}]}],roster:[],world:{connected:true,tickAt:Date.now()},economy:{itemValues:{'Rune scimitar':15000,'Shark':800}}},
  String,(s:any)=>s,String,(n:number)=>n+' gp',()=>'1s',(ns:string[])=>ns.join(','),()=>'',()=>'',()=>'',()=>'',()=>'',()=>'',()=>'',()=>[],pricing({economy:{itemValues:{'Rune scimitar':15000,'Shark':800}}}).price,multiLines,{atlasOperator:()=>true,atlasLiveRoster:()=>false},{activeElement:null},'2d',undefined);
 expect(wpHtml).toContain('lvl 46 · multi');
 expect(wpHtml).toContain('Kept on death');
 expect(wpHtml).toContain('Rune scimitar, Shark');
 const hsCode=shell.slice(shell.indexOf('  function wildernessHotspotsBox()'),shell.indexOf('  function wildernessWatchBox()'));
 const hsHtml=new Function('S','E','safeName','window',`${hsCode};return wildernessHotspotsBox();`)(
  {
   wildernessOverlay:{bands:[{label:'Lvl 1–20 (Tele)',colour:'#86c862',note:'Tele'},{label:'Lvl 21–30 (Glory)',colour:'#e8a844',note:'Glory'},{label:'Lvl 31+ (Deep Wild)',colour:'#e05347',note:'Blocked'}],hotspots:[{label:'Wilderness Edge',x:3094,z:3520,wild:1,note:'Ditch'},{label:"Rogue's Castle",x:3285,z:3930,wild:52,note:'Castle'}],resolveTarget:(b:any)=>b.target||null},
   bots:[{name:'IronHaggis',inWorld:true,pos:{x:3094,z:3520,level:0},target:{x:3098,z:3955,label:'Mage Bank'}}],
  },
  String,(n:string)=>String(n),{});
 expect(hsHtml).toContain('Lvl 1–20 (Tele)');expect(hsHtml).toContain('Wilderness Edge');expect(hsHtml).toContain("Rogue's Castle");
 expect(hsHtml).toContain('IronHaggis');expect(hsHtml).toContain('Mage Bank (3098, 3955)');
});

test('dashboard lists all rev 289 skills unconditionally, normalizes legacy Stat18 to Slayer, supports !lvl slay, and renders lookup Iron Man badge',()=>{
 const match=shell.match(/^const skills=\[([^\]]+)\];/m);
 expect(match).not.toBeNull();
 const list=JSON.parse(`[${match![1].replace(/'/g,'"')}]`);
 expect(list).toHaveLength(20);
 expect(list).toContain('Slayer');
 for(const post2004 of ['Farming','Construction','Hunter','Sailing'])expect(list).not.toContain(post2004);
 const helpers=shell.slice(shell.indexOf('  const realSkill='),shell.indexOf('const skills=['))
  +'const reportedTotal='+shell.slice(shell.indexOf('const reportedTotal=')+'const reportedTotal='.length,shell.indexOf('\n  function combatObservation('));
 const api=new Function('S',`${helpers}\nreturn {legacySlayerSlot,skillEntry,reportedTotal};`)({});
 const legacy={skills:[{name:'Attack',level:99,xp:1000},{name:'Stat18',level:1,currentLevel:1,xp:0},{name:'Stat19',level:1,currentLevel:1,xp:0},{name:'Runecraft',level:1,xp:0}]};
 expect(api.skillEntry(legacy.skills,'Slayer')).toEqual({name:'Slayer',level:1,currentLevel:1,xp:0});
 expect(api.reportedTotal(legacy)).toBe(101);
 expect(api.reportedTotal({skills:[{name:'Attack',level:99},{name:'Stat18',level:99}]})).toBe(99);
 expect(shell).toContain("if(selectedTab==='skills'){html='<div class=\"skill-grid\">'+skills.map(");
 expect(shell).toContain("const grid=b?skills.map(n=>{const k=skillEntry(b.skills,n)");
 expect(shell).toContain("const grid=l.rows?skills.map(n=>{const r=rank(n),o=ours(n);");
 expect(shell).toContain("slay:'Slayer',slayer:'Slayer'");
 expect(shell).toContain("const imBadge=l.ironman?.ironman===true?' <span class=\"op-badge succeeded\" title=\"Official Iron Man\">IM</span>'");
});

test('Hiscores includes Official Iron Man tab, opponentBox shows Slayer guide, and equipStats shows rev-289 spec & Magic Dart',()=>{
 expect(shell).toContain("['ironman','Iron Man']");
 expect(shell).toContain("else if(hiscoresMode==='ironman')");
 expect(shell).toContain("const isIm=scope==='ironman',list=(isIm?S.ironmanRivals:S.rivals)||[]");
 const slayerFn=shell.slice(shell.indexOf('  const SLAYER_GUIDE='),shell.indexOf('  function opponentDropsHtml('));
 const guide=new Function('E',`${slayerFn}\nreturn slayerGuideHtml;`)(String);
 expect(guide('Abyssal demon')).toBe('<div class="opponent-slayer">Slayer 85</div>');
 expect(guide('Gargoyle')).toBe('<div class="opponent-slayer">Slayer 75 · Rock hammer</div>');
 expect(guide('Aberrant specter')).toBe('<div class="opponent-slayer">Slayer 60 · Nose peg</div>');
 expect(guide('Goblin')).toBe('');
 expect(shell).toContain('opponent-hp');
 expect(shell).toContain('slayerGuideHtml(name)+opponentDropsHtml(o.type,name)');
 expect(shell).toContain("'Energy Drain'");
 expect(shell).toContain("'Quick Smash'");
 expect(shell).toContain("Magic Dart</span><b>max '+(Math.floor(mg/10)+10)+' (Slayer 55)</b>");
});

test('wildLine in overlay shows multi-way vs single-way combat zone',()=>{
 expect(shell).toContain("(p.multi?' · multi-way':' · single-way')");
 expect(shell).toContain("inMulti({x:l.wild.x,z:l.wild.z,level:l.wild.plane??0})?' · multi-way':' · single-way'");
});

test('Prayer tab renders the 15 rev 289 prayers and locks prayers above Prayer level',()=>{
 const start=shell.indexOf("    if(selectedTab==='prayer'){"),end=shell.indexOf("    if(selectedTab==='magic'){");
 const code=shell.slice(start,end);
 const render=(lv:number,cur=lv)=>new Function('b','E','asset','level','wornBonuses','prayerLasts','dur',`const selectedTab='prayer';let html='';${code};return html;`)({name:'test'},String,(f:string)=>f,()=>({level:lv,currentLevel:cur}),()=>[0,0,0,0,0,0,0,0,0,0,0,0,5],()=>100,()=>'1m');
 const h25=render(25);
 expect(h25).toContain('Thick Skin (level 1)');
 expect(h25).toContain('Protect Item (level 25)');
 expect(h25).toContain('prayer-locked" title="Steel Skin');
 expect(h25).not.toContain('Piety');
 expect(h25).not.toContain('Smite');
 expect(h25).toContain('Prayer: 25 / 25 · Bonus +5');
});

test('Magic tab renders rev 289 spells, counts casts, and locks missing runes or levels',()=>{
 const start=shell.indexOf("    if(selectedTab==='magic'){"),end=shell.indexOf("    const active=document.activeElement");
 const code=shell.slice(start,end);
 const runeCastsSrc=shell.slice(shell.indexOf('  function runeCasts('),shell.indexOf('  function bestSpell('));
 const spellbookData={spells:[['Varrock teleport',25,[['Fire rune',1],['Air rune',3],['Law rune',1]]]],staffs:{'Fire rune':['Staff of fire']},combat:[['Wind Strike',1,2,[['Mind rune',1],["Air rune",1]],null,55],['Fire Wave',75,20,[['Blood rune',1],['Fire rune',7],['Air rune',5]],null,425],['Entangle',79,5,[['Nature rune',4],['Water rune',5],['Earth rune',5]],null,890]]};
 const bot={skills:[{name:'Magic',level:80}],equipment:[{slot:3,name:'Staff of fire'}],inventory:[{name:'Nature rune',count:10},{name:'Air rune',count:30},{name:'Cosmic rune',count:4},{name:'Unpowered orb',count:2},{name:'Water rune',count:15},{name:'Earth rune',count:15},{name:'Body rune',count:2},{name:'Soul rune',count:1},{name:'Law rune',count:1},{name:'Blood rune',count:2}]};
 const html=new Function('b','E','asset','curLevel','spellbookData','teleLine',`${runeCastsSrc}const selectedTab='magic';let html='';${code};return html;`)(bot,String,(f:string)=>f,()=>80,spellbookData,()=>'');
 expect(html).toContain('spell-icon" title="High Level Alchemy (Magic 55) · alch · ×10"');
 expect(html).toContain('spell-icon" title="Varrock teleport (Magic 25) · teleport · ×1"');
 expect(html).toContain('spell-locked" title="Wind Strike (Magic 1)');
 expect(html).toContain('spell-icon" title="Confuse (Magic 3)');
 expect(html).toContain('spell-icon" title="Bind (Magic 20)');
 expect(html).toContain('spell-icon" title="Charge Air Orb (Magic 66) · charge orb · ×1"');
 expect(html).toContain("magicon.png');background-position:-180px -20px");
 expect(html).toContain('spell-enchant-level-1-jewellery.png');
 expect(html).toContain('spell-enchant-level-5-jewellery.png');
 expect(html).toContain("magicon.png');background-position:-440px -20px");
 expect(html).toContain("magicon.png');background-position:-480px -20px");
 expect(html).toContain('spell-crumble-undead.png');
 expect(html).toContain("magicon.png');background-position:-240px -20px");
 expect(html).toContain("magicon2.png');background-position:-40px 0px");
 const lockedHtml=new Function('b','E','asset','curLevel','spellbookData','teleLine',`${runeCastsSrc}const selectedTab='magic';let html='';${code};return html;`)({...bot,inventory:[]},String,(f:string)=>f,()=>75,spellbookData,()=>'');
 expect(lockedHtml).toContain("magicoff2.png');background-position:-40px 0px");
 expect(lockedHtml).toContain("magicoff.png');background-position:-180px -20px");
 expect(html).not.toContain('spell-fire-wave.png');
 expect(html).not.toContain('spell-charge-air-orb.png');
 expect(html).not.toContain('spell-vulnerability.png');
 expect(html).not.toContain('spell-enfeeble.png');
 expect(html).not.toContain('spell-stun.png');
 expect(html).not.toContain('spell-entangle.png');
 expect(html).not.toContain('Ice Barrage');
});

test('Prayer tab highlights active prayers from progressionContext without fabricating absent state',()=>{
 const start=shell.indexOf("    if(selectedTab==='prayer'){"),end=shell.indexOf("    if(selectedTab==='magic'){");
 const code=shell.slice(start,end);
 const prayers=Array(15).fill(false);prayers[14]=true;prayers[8]=true;
 const render=(bot:any)=>new Function('b','E','asset','level','wornBonuses','prayerLasts','dur','S',`const selectedTab='prayer';let html='';${code};return html;`)(bot,String,(f:string)=>f,()=>({level:45,currentLevel:45}),()=>[0,0,0,0,0,0,0,0,0,0,0,0,5],()=>100,()=>'1m',{world:{tickMs:600}});
 const onHtml=render({name:'test',progressionContext:{prayers}});
 expect(onHtml).toContain('prayer-icon active" title="Protect from Melee (level 43)');
 expect(onHtml).toContain('prayer-icon active" title="Protect Item (level 25)');
 expect(onHtml).toContain('Active: Protect Item, Protect from Melee');
 const offHtml=render({name:'test'});
 expect(offHtml).not.toContain('prayer-icon active');
 expect(offHtml).not.toContain('Active:');
});

test('game tab CSS top row fits 5 tabs and weapon special costs match rev 289',()=>{
 const css=readFileSync(new URL('./client-shell.css',import.meta.url),'utf8');
 expect(css).toContain('.game-hud .game-tabs .tab-row:first-of-type{grid-template-columns:repeat(5,minmax(0,1fr))!important}');
 expect(css).toContain('@media(max-width:479px){.game-hud:not(.chat-hidden) .game-pvp-hud{bottom:481px}');
 const combatCode=shell.slice(shell.indexOf("  // Equipment Stats (the game's"),shell.indexOf("  // Items kept on death (RuneLite's"));
 const harness=new Function('asset','fetch','E','window','weaponSpeedData',`${combatCode};return {equipStats,set:(i)=>{itemBonusData=i;}};`)((n:string)=>n,()=>new Promise(()=>{}),String,{},{'Magic shortbow':4,'Magic longbow':6,'Rune claws':4,'Rune thrownaxe':5});
 harness.set({'Magic shortbow':[0,0,0,0,69,0,0,0,0,0,0,0,0],'Magic longbow':[0,0,0,0,69,0,0,0,0,0,0,0,0],'Rune claws':[26,39,0,0,0,0,19,0,0,0,39,0,0],'Rune thrownaxe':[0,0,0,0,32,0,0,0,0,0,0,0,0]});
 const msb=harness.equipStats({skills:[{name:'Ranged',level:70,currentLevel:70}],equipment:[{slot:3,name:'Magic shortbow'}]});
 expect(msb).toContain('Magic shortbow (35%)');
 expect(msb).toContain('4 ticks (2.4s)');
 expect(harness.equipStats({skills:[{name:'Ranged',level:70,currentLevel:70}],equipment:[{slot:3,name:'Magic longbow'}]})).toContain('Magic longbow (35%)');
 expect(harness.equipStats({skills:[{name:'Strength',level:70,currentLevel:70}],equipment:[{slot:3,name:'Rune claws'}]})).toContain('Rune claws (25%)');
 expect(harness.equipStats({skills:[{name:'Ranged',level:70,currentLevel:70}],equipment:[{slot:3,name:'Rune thrownaxe'}]})).toContain('Rune thrownaxe (10%)');
});

test('Gear Advisor handles rev 289 ID tiers, quests, tools, operator privacy and unobserved equipment',()=>{
 const block=shell.slice(shell.indexOf('  // Gear & Upgrade Advisor:'),shell.indexOf('  new MutationObserver(followTitle)'));
 const setup=(bot:any,owner=true)=>{
  const els=new Map<string,any>([['#client-diag',{hidden:true,innerHTML:''}]]);
  const win:any={atlasOperator:()=>owner};
  const env={
   account:()=>bot,S:{bots:[bot],roster:[],world:{tickMs:600},capacity:{fresh:true,active:15,cap:25,freeGB:6.8,headroomGB:2.8,queued:0},diagnostics:{failLoops:[],leases:[]}},
   E:String,safeName:(n:string)=>String(n),icon:(i:any)=>`[${i?.id??i?.name}]`,asset:String,age:()=>'5s',
   equipmentValue:(t:any,i:any)=>t?.[i?.id]??t?.[i?.name],itemBonusData:{1333:[7,45,-2,0,0,0,1,0,0,0,44,0,0],1135:[0,0,0,0,15,0,32,0,0,0,0,0,0]},weaponSpeedData:{1333:4},
   wornBonuses:(b:any)=>b.equipmentObserved===false?null:[7,45,-2,0,15,0,33,0,0,0,44,0,0],curLevel:()=>70,maxHit:(lv:number,s:number,st:number)=>Math.floor(((lv+8+st)*(s+64)+320)/640),
   bestSpell:()=>null,wildLevel:()=>0,inMulti:()=>false,pvpState:()=>null,hud:{querySelector:()=>null},$:(s:string)=>els.get(s),
   window:win,fetch:undefined,plugin:{querySelector:()=>null},document:{},
  };
  return {els,win,...new Function(...Object.keys(env),`${block};return {gearAdvisorFor,gearAdvisorPanel,equipAdvisorHtml,titleDiag};`)(...Object.values(env))};
 };
 // Green d'hide body (1135) must recommend Black d'hide body (2503) at Ranged 70 / Def 40 on body-ranged without mixing melee plate, and melee Rune body/legs stay separated on body-melee / legs-melee.
 const rangerBot={name:'Ranger1',combat:80,skills:[{name:'Attack',level:60},{name:'Strength',level:70},{name:'Defence',level:40},{name:'Ranged',level:70},{name:'Magic',level:50},{name:'Mining',level:41}],
  equipment:[{slot:3,id:1333,name:'Rune scimitar'},{slot:4,id:1135,name:'Dragonhide body'}],
  inventory:[{id:1269,name:'Steel pickaxe',count:1}],bank:[{id:1305,name:'Dragon longsword',count:1}],
  quests:[{name:'Lost City',state:'not started'},{name:'Dragon Slayer',state:'complete'}]};
 const ownerAdvice=setup(rangerBot,true).gearAdvisorFor(rangerBot);
 expect(ownerAdvice.rows.find((r:any)=>r.id==='body-ranged')).toMatchObject({status:'ready',target:{id:2503,name:'Dragonhide body (Black)'}});
 expect(ownerAdvice.rows.find((r:any)=>r.id==='melee-weapon')).toMatchObject({status:'ready',target:{id:4153,name:'Granite maul'}});
 expect(ownerAdvice.rows.find((r:any)=>r.id==='pickaxe')).toMatchObject({status:'ready',target:{id:1275,name:'Rune pickaxe'}});
 const meleeBot={name:'Melee1',combat:85,skills:[{name:'Attack',level:60},{name:'Strength',level:70},{name:'Defence',level:40},{name:'Ranged',level:50},{name:'Magic',level:1}],
  equipment:[{slot:4,id:1127,name:'Rune platebody'},{slot:7,id:1079,name:'Rune platelegs'}],
  inventory:[],bank:[],quests:[{name:'Dragon Slayer',state:'complete'}]};
 const meleeAdvice=setup(meleeBot,true).gearAdvisorFor(meleeBot);
 expect(meleeAdvice.rows.find((r:any)=>r.id==='body-melee')).toMatchObject({status:'locked',target:{id:3140,name:'Dragon chainbody'},reason:'Needs Defence 60'});
 expect(meleeAdvice.rows.find((r:any)=>r.id==='legs-melee')).toMatchObject({status:'locked',target:{id:4087,name:'Dragon platelegs'},reason:'Needs Defence 60'});
 const rangeBot={...meleeBot,equipment:[{slot:4,id:2499,name:'Dragonhide body'},{slot:7,id:1099,name:'Dragonhide chaps'}]};
 const rangeAdvice=setup(rangeBot,true).gearAdvisorFor(rangeBot);
 expect(rangeAdvice.rows.find((r:any)=>r.id==='body-ranged')).toMatchObject({status:'locked',target:{id:2501,name:'Dragonhide body (Red)'},reason:'Needs Ranged 60'});
 expect(rangeAdvice.rows.find((r:any)=>r.id==='legs-ranged')).toMatchObject({status:'ready',target:{id:2493,name:'Dragonhide chaps (Blue)'}});
 // A tier below the worn one is never the next target, even when its quest is not done.
 const chainBot={...meleeBot,skills:[...meleeBot.skills.filter(s=>s.name!=='Defence'),{name:'Defence',level:70}],equipment:[{slot:4,id:3140,name:'Dragon chainbody'}],quests:[{name:'Dragon Slayer',state:'not started'}]};
 const chainRow=setup(chainBot,true).gearAdvisorFor(chainBot).rows.find((r:any)=>r.id==='body-melee');
 expect(chainRow.current?.name).toBe('Dragon chainbody');expect(chainRow.target?.name).not.toBe('Rune platebody');expect(chainRow.reason).not.toContain('Dragon Slayer');
 // Populated /api/gear-catalog with empty requires.skills:{} must NEVER wipe tier.skills; Dragon halberd keeps Strength 30.
 const harness=setup(rangerBot,true);
 harness.win.atlasGearCatalog([
  {id:3751,requires:{skills:{},quest:null}},
  {id:2417,requires:{skills:{},quest:null}},
  {id:892,requires:{skills:{},quest:null}},
  {id:1275,requires:{skills:{attack:40},quest:null}},
  {id:3204,requires:{skills:{attack:60,strength:30},quest:'Regicide'}},
 ]);
 const lvl1={name:'Noob',skills:[{name:'Attack',level:1},{name:'Strength',level:1},{name:'Defence',level:1},{name:'Ranged',level:1},{name:'Magic',level:1},{name:'Mining',level:41}],equipment:[],inventory:[],quests:[]};
 const lvl1Adv=harness.gearAdvisorFor(lvl1);
 expect(lvl1Adv.rows.find((r:any)=>r.id==='helm')).toMatchObject({status:'ready',target:{id:1153,name:'Iron full helm'}});
 expect(lvl1Adv.rows.find((r:any)=>r.id==='magic-weapon')).toMatchObject({status:'ready',target:{id:1387,name:'Staff of fire'}});
 expect(lvl1Adv.rows.find((r:any)=>r.id==='ammo')).toMatchObject({status:'ready',target:{id:884,name:'Iron arrow'}});
 expect(lvl1Adv.rows.find((r:any)=>r.id==='pickaxe')).toMatchObject({status:'ready',target:{id:1275,name:'Rune pickaxe'},reason:'Mining 41'});
 const mid={...lvl1,skills:[{name:'Attack',level:60},{name:'Strength',level:25},{name:'Defence',level:40},{name:'Ranged',level:35},{name:'Magic',level:55},{name:'Slayer',level:1}],equipment:[{slot:0,id:1163,name:'Rune full helm'},{slot:3,id:1434,name:'Dragon mace'},{slot:3,id:1409,name:'Staff of iban'},{slot:13,id:890,name:'Adamant arrow'}],quests:[{name:'Lost City',state:'complete'},{name:"Hero's Quest",state:'complete'},{name:'Regicide',state:'complete'},{name:'The Fremennik Trials',state:'complete'}]};
 const midAdv=harness.gearAdvisorFor(mid);
 expect(midAdv.rows.find((r:any)=>r.id==='helm')).toMatchObject({status:'locked',target:{id:3751,name:'Berserker helm'},reason:'Needs Defence 45'});
 expect(midAdv.rows.find((r:any)=>r.id==='magic-weapon')).toMatchObject({status:'locked',target:{id:4170,name:"Slayer's staff"},reason:'Needs Slayer 55'});
 expect(midAdv.rows.find((r:any)=>r.id==='ammo')).toMatchObject({status:'locked',target:{id:892,name:'Rune arrow'},reason:'Needs Ranged 40'});
 expect(midAdv.rows.find((r:any)=>r.id==='melee-weapon')).toMatchObject({status:'locked',target:{id:3204,name:'Dragon halberd'},reason:'Needs Strength 30'});
 // Completing Lost City reveals banked Dragon longsword to operator as 'owned', but hides bank from public viewer.
 const completed={...rangerBot,quests:[{name:'Lost City',state:'complete'},{name:'Dragon Slayer',state:'complete'}]};
 expect(setup(completed,true).gearAdvisorFor(completed).rows.find((r:any)=>r.id==='melee-weapon')).toMatchObject({status:'owned',target:{id:1305},reason:'Held in bank'});
 expect(setup(completed,false).gearAdvisorFor(completed).rows.find((r:any)=>r.id==='melee-weapon')).toMatchObject({status:'ready',target:{id:1305}});
 // Unobserved equipment must never leak worn gear into Gear Advisor.
 const hidden={...completed,equipmentObserved:false};
 const panel=setup(hidden,true).gearAdvisorPanel();
 expect(panel).toContain('Equipment is not reported for this account');
});

test('Wilderness & PvP HUD displays skull bracket, multiway crossed swords, sa_energy bar, overhead prayer, timers and title diagnostics',()=>{
 const block=shell.slice(shell.indexOf('  // Gear & Upgrade Advisor:'),shell.indexOf('  new MutationObserver(followTitle)'));
 const wildHelpers=shell.slice(shell.indexOf('  const wildLevel=p=>'),shell.indexOf('  function pvpState('));
 const multiLines=[[3064,3872,3064,3888,0],[3072,3872,3072,3888,0],[3064,3872,3072,3872,0],[3064,3888,3072,3888,0]];
 const run=(bot:any,owner=true,diag={failLoops:[{name:'IronHaggis',goal:'pk',error:'no food',runs:4,medianSec:9,lastAt:1000}],leases:[{side:'cloud',host:'c1',pid:12,at:100,ageMs:1_200_000,stale:true}]})=>{
  const pvpEl:any={hidden:true,innerHTML:'',_h:''},diagEl:any={hidden:true,innerHTML:'',_h:''};
  const env={
   account:()=>bot,S:{bots:[bot],roster:[['Enemy',3070,3880,0,100]],world:{tickMs:600},capacity:{fresh:true,active:14,cap:25,freeGB:6.8,headroomGB:2.8,queued:1},diagnostics:diag},
   E:String,safeName:(n:string)=>String(n),icon:String,asset:String,age:(ms:number)=>Math.round(ms/60000)+'m',ago:(ms:number)=>Math.round(ms/60000)+'m',multiLines,
   equipmentValue:()=>null,itemBonusData:{},weaponSpeedData:{},wornBonuses:()=>null,curLevel:()=>70,maxHit:()=>10,bestSpell:()=>null,
   pvpState:(b:any)=>({wild:46,multi:true,threats:[{name:'Enemy',combat:100}]}),hud:{querySelector:(s:string)=>s==='.game-pvp-hud'?pvpEl:null},$:(s:string)=>s==='#client-diag'?diagEl:null,
   window:{atlasOperator:()=>owner},fetch:undefined,
  };
  const fn=new Function(...Object.keys(env),`${wildHelpers}${block};pvpHud();titleDiag();return {pvpHudData};`)(...Object.values(env));
  return {pvpHtml:pvpEl.innerHTML,pvpHidden:pvpEl.hidden,diagHtml:diagEl.innerHTML,diagHidden:diagEl.hidden,data:fn.pvpHudData(bot,Date.now())};
 };
 const prayers=Array(15).fill(false);prayers[14]=true;
 const active=run({name:'Tribrid',inWorld:true,combat:90,pos:{x:3070,z:3880,level:0},saEnergy:550,specialActive:true,equipment:[{slot:3,name:'Dragon dagger(p)'}],progressionContext:{prayers},freezeTicks:10,teleblockTicks:100,antifireTicks:50,antipoisonTicks:30,action:'stun'});
 expect(active.pvpHidden).toBe(false);
 expect(active.pvpHtml).toContain('Level: 46');
 expect(active.pvpHtml).toContain('Lvl 44-126');
 expect(active.pvpHtml).toContain('class="pvp-multi"');
 expect(active.pvpHtml).toContain('1 in range');
 expect(active.pvpHtml).toContain('Special Attack: 55%');
 expect(active.pvpHtml).toContain('width:55%');
 expect(active.pvpHtml).toContain('prayer-protect-from-melee.png');
 expect(active.pvpHtml).toContain('STUNNED');
 expect(active.pvpHtml).toContain('FROZEN 6s');
 expect(active.pvpHtml).toContain('TB 60s');
 expect(active.pvpHtml).toContain('ANTIFIRE 30s');
 expect(active.pvpHtml).toContain('ANTIPOISON 18s');
 // The title bar of the owner: bot slots, free memory, loops while the server sends no list of needs, and stale leases.
 expect(active.diagHidden).toBe(false);
 expect(active.diagHtml).toContain('14/25');
 expect(active.diagHtml).toContain('(11 free)');
 expect(active.diagHtml).toContain('<button class="title-chip" data-open-plugin="machine" title="New bots can use 2.8 GB.">Free memory <b>6.8 GB</b>');
 expect(active.diagHtml).toContain('<b>1</b> loop');
 expect(active.diagHtml).toContain('IronHaggis');
 expect(active.diagHtml).toContain('<b>1</b> side is silent');
 // Unreported sa_energy and prayers stay unknown rather than fabricating values; outside multiway shows Single; spectator hides title diagnostics.
 const minimal=run({name:'Tribrid',inWorld:true,combat:90,pos:{x:3090,z:3536,level:0},equipment:[{slot:3,name:'Magic shortbow'}]},false);
 expect(minimal.pvpHtml).toContain('class="pvp-single"');
 expect(minimal.pvpHtml).toContain('Magic shortbow: 35% special');expect(minimal.pvpHtml).toContain('The account does not report the energy that is left.');
 expect(minimal.pvpHtml).toContain('Overhead unknown');
 expect(minimal.pvpHtml).toContain('Freeze timer unknown');
 expect(minimal.diagHidden).toBe(true);
});

test('minimap wildOverlay renders danger boundaries, hotspots, targets and wall edge RAF cleans up on release',()=>{
 const code=shell.slice(shell.indexOf('  function minimap(){'),shell.indexOf('  // A click on the minimap'));
 const account={name:'Roamer',pos:{x:3094,z:3525,level:0},target:{x:3094,z:3532,label:'Edgeville bank gate'}};
 const hits:any[]=[],strokes:string[]=[];
 const g:any=new Proxy({stroke(){strokes.push(String(g.strokeStyle));}},{get:(o:any,k)=>k in o?o[k]:()=>{}});
 const canvas={width:146,height:151,getContext:()=>g};
 const wildOverlay={hotspots:[{label:'Wilderness Edge',x:3094,z:3520,wild:1,band:'tele'},{label:'Mage Bank / Arena',x:3098,z:3955,wild:55,band:'deep'}],resolveTarget:(b:any)=>b.target||null};
 const env:any={
  S:{bots:[account],roster:[],map:{x0:2900,z0:3500,w:500,h:500,scale:1}},
  hud:{querySelector:(q:string)=>q.endsWith('canvas')?canvas:null},account:()=>account,
  mapWorld:()=>({bots:[account],roster:[]}),window:{atlasWildOverlay:wildOverlay},mode:'2d',st:()=>['on'],safeName:String,
  hl:{wildOverlay:true},clipLine:(x0:number,z0:number,x1:number,z1:number)=>([x0,z0,x1,z1]),
 };
 const res=new Function(...Object.keys(env),`let miniView;${code};minimap();return minimap.hits;`)(...Object.values(env));
 for(const h of res)hits.push(h[2]);
 expect(hits).toContain('Wilderness Edge (Wildy 1)');
 expect(hits).toContain('Target: Edgeville bank gate');
 expect(strokes).toContain('#86c862');
 expect(strokes).toContain('#e8a844');
 expect(strokes).toContain('#e05347');
 expect(strokes).toContain('#58d5ff');
 const css=readFileSync(new URL('./client-shell.css',import.meta.url),'utf8');
 expect(css).toContain('max-width:calc(50vw - 180px)');
 expect(css).toContain('overflow-x:hidden');
 expect(shell).toContain('cancelAnimationFrame(d.wait)');
 const ovCode=shell.slice(shell.indexOf('  // Highlights in the 3D view'),shell.indexOf("  // Respawn timers (RuneLite's Mining"));
 const liveBot={name:'LiveRoam',inWorld:true,live:{x:3094,z:3522,level:0},target:{x:3094,z:3540,label:'Ditch target'}};
 const ov=new Function('S','account','asset','fetch','localStorage','window','wildLevel','pvpState','recap','respawnRows','VIEWER','$','nf','location',`${ovCode};return overlayMessage();`)(
  {economy:{itemValues:{}},rivals:[]},()=>liveBot,(n:string)=>n,()=>new Promise(()=>{}),{getItem:()=>null,setItem:()=>{}},{atlasCam3d:{x:3094,z:3530,at:Date.now()},atlasWildOverlay:{resolveTarget:(b:any)=>b.target||null}},()=>1,()=>null,{state:'idle'},()=>[],{state:'loading'},()=>null,String,{origin:''});
 expect(ov.lines).toContainEqual({x0:3094,z0:3522,x1:3094,z1:3540,l:0,colour:'#58d5ff',label:'Ditch target'});
});

test('HUD layering clears desktop opponent/XP globes and infoboxes track b.live with safeName masking',()=>{
 const css=readFileSync(new URL('./client-shell.css',import.meta.url),'utf8');
 expect(css).toContain('@media(min-width:741px){.game-hud:has(.xp-globes:not(:empty)) .game-opponent{top:54px}}');
 expect(css).toMatch(/\.game-places\{[^}]*z-index:44/);
 expect(css).toMatch(/\.game-bank\{[^}]*z-index:46/);
 expect(css).toContain('.xp-row:focus-visible');

 const code=shell.slice(shell.indexOf('  function infoboxes(){'),shell.indexOf('  // Board progress'));
 const el:any={innerHTML:''};
 let curBot:any={name:'Scout',inWorld:true,live:{x:3100,z:3550,level:0,seen:Date.now()},skills:[],combat:80};
 const threat={name:'Haggis',combat:81,dist:4};
 const run=new Function('S','account','hud','E','asset','skillFile','dur','age','realSkill','safeName','wildLevel','pvpState',code+';return infoboxes;')(
  {bots:[curBot,{name:'Buddy',inWorld:true}],roster:[['Scout',3100,3550,0,80],['Buddy',3104,3552,0,70],['Outsider',3110,3545,0,75]]},
  ()=>curBot,
  {querySelector:()=>el},
  String,(n:string)=>n,(n:string)=>n.toLowerCase(),String,String,()=>true,
  (n:string)=>String(n),
  ()=>3,
  ()=>({wild:3,multi:false,threats:[threat]}),
 );
 run();
 expect(el.innerHTML).toContain('2 players within 15 tiles · 1 ours');
 curBot={...curBot,pos:{x:3100,z:3550,level:0}};
 run();
 expect(el.innerHTML).toContain('Haggis (81, 4 tiles)');
});

test('XP Tracker archives positive session XP/EHP on reset across account keys and clears history on demand',()=>{
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 let now=1_000,stored='{}',bot:any={name:'MainActual',started:10,goalSkill:'Mining',goalLevel:99,xpPerHour:0,timeline:'x',skills:[{name:'Mining',xp:1000}]};
 const nodes:any={},panel:any={querySelector:(s:string)=>nodes[s]??={innerHTML:'',textContent:''},contains:()=>false};
 const xpCode=shell.slice(shell.indexOf("  const XP_STORE='atlas-xp-baselines';"),shell.indexOf('  // Hiscore plugin'));
 const actions=shell.slice(shell.indexOf("if(e.target.closest('[data-xp-reset]'))"),shell.indexOf("if(e.target.closest('[data-xp-pause]'))"));
 const env:any={
  body:{querySelector:()=>panel},account:()=>bot,sel:'StaleSel',S:{bots:[],world:{tickMs:400}},
  window:{atlasXp:X,atlasOperator:()=>true},Date:{now:()=>now},
  localStorage:{getItem:()=>stored,setItem:(_k:string,v:string)=>{stored=v;}},
  document:{activeElement:null},put:(el:any,h:string)=>{el.innerHTML=h;},
  E:String,safeName:(n:string)=>n==='MainActual'?'Main':n,nf:String,dur:(ms:number)=>Math.round(ms/1000)+'s',
  efficiencyBox:()=>'',calcBox:()=>'',asset:String,skillFile:String,skillEntry:(list:any[],n:string)=>list?.find((s:any)=>s.name===n),
 };
 const api=new Function(...Object.keys(env),`let calcSkill=null,calcTarget=null,calcAccount=null,xpHideMaxed=false,xpSort='rate';${xpCode};return {refreshXp,click:(attr)=>((e)=>{${actions}})({target:{closest:(s)=>s==='['+attr+']'?{}:null}})};`)(...Object.values(env));

 api.refreshXp();
 now+=60_000;
 bot={...bot,skills:[{name:'Mining',xp:1000+970}]};
 api.refreshXp();
 api.click('data-xp-reset');

 expect(nodes['.xp-history'].innerHTML).toContain('Recent sessions');
 expect(nodes['.xp-history'].innerHTML).toContain('+970 xp');
 expect(nodes['.xp-history'].innerHTML).toContain('Mining +970');
 const parsed=JSON.parse(stored);
 expect(parsed.MainActual.at).toBe(61_000);
 expect(parsed.__history.Main).toBeDefined();
 expect(JSON.stringify(parsed.__history)).not.toContain('MainActual');

 api.click('data-xp-clear-history');
 expect(nodes['.xp-history'].innerHTML).toBe('');
 expect(JSON.parse(stored).__history.Main).toBeUndefined();
});

test('Prayer tab names, levels and drains are the values of the content prayer tables',()=>{
 const content=new URL('../../vendor/rs-sdk/server/content/scripts/skill_prayer/configs/',import.meta.url);
 const rows=readFileSync(new URL('prayers.dbrow',content),'utf8'),enums=readFileSync(new URL('prayers.enum',content),'utf8');
 const drainBlock=enums.split(/^\[/m).find(b=>b.startsWith('prayer_drain_effects]'))!;
 const drain=new Map([...drainBlock.matchAll(/^val=\^(\w+),(\d+)\s*$/gm)].map(m=>[m[1]!,Number(m[2])]));
 // One row of prayers.dbrow per prayer, in the order of the prayer buttons: name, level, and the drain of its constant.
 const want=rows.split(/^\[/m).flatMap(b=>{
  const p=b.match(/^data=prayer,\^(\w+)\s*$/m),n=b.match(/^data=name,(.+?)\s*$/m),l=b.match(/^data=level,(\d+)\s*$/m);
  return p&&n&&l?[[n[1]!,Number(l[1]),drain.get(p[1]!)]]:[];
 });
 const line=shell.split('\n').find(l=>l.trimStart().startsWith('const prayers=[['))!;
 const table=new Function(`${line};return prayers;`)() as [string,number,string,number,string][];
 expect(want.length).toBe(15);expect(drain.size).toBe(15);
 expect<unknown>(table.map(([name,level,,d])=>[name,level,d])).toEqual(want);
 // prayers.enum:4-6: Thick Skin, Burst of Strength and Clarity of Thought drain 3.
 expect(table.slice(0,3).map(x=>x[3])).toEqual([3,3,3]);
});

// A run with no goal text ends as "stopped", not "stopped:" with nothing after it.
// The page has no race in the first seconds after a start of its server.
test('chat: a line that is not from today shows its day',()=>{
 const code=shell.split('\n').find(l=>l.startsWith('  const stamp=at=>'))!,now=new Date(2026,11,25,8,5);
 class Clock extends Date{constructor(...a:any[]){super(...(a.length?a:[now.getTime()]) as [number]);}}
 const stamp=new Function('Date',`${code};return at=>stamp(at).replace(/<[^>]+>/g,'');`)(Clock);
 expect(stamp(new Date(2026,11,25,0,33).getTime())).toBe('[00:33] ');
 expect(stamp(new Date(2026,11,24,23,59).getTime())).toBe('[24 Dec 23:59] ');
 expect(stamp(new Date(2025,11,25,8,5).getTime())).toBe('[25 Dec 08:05] ');
 expect(stamp(null)).toBe('');
});
test('chat: a finished stage of a run stays out before the page has the race',()=>{
 const code=shell.slice(shell.indexOf('  function chatFeed(){'),shell.indexOf('  // Desktop notifications'));
 const pushed:any[]=[];
 const S:any={events:[],results:[{at:1,name:'HaggisNew',ok:true,text:'plan-64',run:true},{at:2,name:'HaggisNew',ok:false,text:'died',run:true},{at:3,name:'Woodpecker',ok:true,text:'aio logistics'}]};
 const window:any={atlasOperator:()=>false,atlasHousekeeping:()=>false,atlasJobName:(t:any)=>String(t??'')};
 new Function('S','window','seen','safeName','toBrowserAt','pushChat',`let welcomed=true;${code};chatFeed();`)(S,window,new Set(),String,(n:number)=>n,(...items:any[])=>pushed.push(...items));
 expect(pushed.map(i=>i.name+': '+i.text)).toEqual(['HaggisNew: stopped: died','Woodpecker: finished: aio logistics']);
});

test('chat: a run result with no goal text has no dangling colon',()=>{
 const code=shell.slice(shell.indexOf('  function chatFeed(){'),shell.indexOf('  // Desktop notifications'));
 const pushed:any[]=[];
 const window:any={atlasOperator:()=>false,atlasHousekeeping:()=>false,atlasJobName:(t:any)=>String(t??'')};
 const S:any={events:[],results:[{at:1,name:'Magicwanda',ok:false,text:''},{at:2,name:'Woodpecker',ok:true,text:'aio logistics'}]};
 new Function('S','window','seen','safeName','toBrowserAt','pushChat',`let welcomed=true;${code};chatFeed();`)(S,window,new Set(),String,(n:number)=>n,(...items:any[])=>pushed.push(...items));
 expect(pushed.map(i=>i.name+': '+i.text)).toEqual(['Magicwanda: stopped','Woodpecker: finished: aio logistics']);
});

test('XP Tracker offers the Most idle sort only when a playing bot has a tick timeline',()=>{
 const start=shell.indexOf('      const live=botsList.filter(x=>x.fresh'),code=shell.slice(start,shell.indexOf('      put(panel,',start));
 require('./xp-tracker.js');
 const X=(globalThis as any).atlasXp;
 const run=(botsList:any[],xpSort:string)=>new Function('botsList','xpSort','window',`${code};return {sort,order:live.map(x=>x.name)};`)(botsList,xpSort,{atlasXp:X});
 const bots=[{name:'Fast',fresh:true,xpPerHour:900},{name:'Slow',fresh:true,xpPerHour:100}];
 expect(run(bots,'waste')).toEqual({sort:'',order:['Fast','Slow']});
 const timed=run([...bots,{name:'Lazy',fresh:true,xpPerHour:50,timeline:'iiiiiiiiii'}],'waste');
 expect(timed.sort).toContain('data-xp-sort="waste">Most idle');expect(timed.order[0]).toBe('Lazy');
});

// A session that began before the page opened has no login the page saw. Its published uptime stops at the file's time
// (up to 10 minutes old): the length runs from the worker's start to the logout.
test('logout line: an unseen login counts from the worker start, not the frozen published uptime',()=>{
 const code=shell.slice(shell.indexOf('  const worldSeen=new Map(),rankSeen=new Map();'),shell.indexOf('  function levelUps(){'));
 let clock=10_000_000;
 const chat:any[]=[],b:any={name:'Gamma',inWorld:true,uptime:3_000,started:10_000_000-720_000,skills:[],flow:{loot:[]}};
 const env:any={S:{bots:[b],boards:[],economy:{itemValues:{}},clockOffset:0},chat,renderChat:()=>{},safeName:String,nf:String,gp:String,dur:(ms:number)=>Math.round(ms/1000)+'s',Date:{now:()=>clock}};
 const moments=new Function(...Object.keys(env),'price','toBrowserAt',`${code};return moments;`)(...Object.values(env),pricing(env.S).price,(at:number)=>at);
 moments();
 clock+=60_000;b.inWorld=false;moments();
 expect(chat.map(c=>c.text)).toEqual(['Gamma has logged out after 780s.']);
});

test('syncOrbs reconciles orb DOM nodes in place and redraws canvases only when fill fraction changes',()=>{
 const start=shell.indexOf('  function syncOrbs('),code=shell.slice(start,shell.indexOf('  function refresh(){'));
 let draws=0;
 const makeEl=()=>({title:'',children:[] as any[],firstElementChild:null as any,lastElementChild:null as any});
 const orbBox:any={_ids:'',children:[] as any[],_innerSets:0};
 Object.defineProperty(orbBox,'innerHTML',{set(html:string){
  orbBox._innerSets++;
  orbBox.children=[...html.matchAll(/data-orb="([^"]+)"/g)].map(m=>{
   const row=makeEl(),canvas={dataset:{orb:m[1],frac:''}},num={textContent:'',style:{color:''}};
   row.firstElementChild=canvas;row.lastElementChild=num;return row;
  });
 }});
 let tick=0;
 const syncOrbs=new Function('healthNote','regenHpText','prayerText','orbColour','drawOrb','Date',`${code};return syncOrbs;`)
  (()=>'',()=>` · regen 0:${String(59-(++tick)).padStart(2,'0')}`,()=>'',()=>'rgb(0,255,0)',()=>{draws++;},{now:()=>1_000_000});
 const rows=[['hp','Hitpoints',50,100],['run','Run energy',80,100]];
 syncOrbs(orbBox,rows,{name:'Bot'},true);
 expect(orbBox._innerSets).toBe(1);expect(draws).toBe(2);
 const firstHpCanvas=orbBox.children[0].firstElementChild;
 // Next tick changes only tooltip countdown; DOM canvases stay intact and drawOrb is skipped.
 syncOrbs(orbBox,rows,{name:'Bot'},true);
 expect(orbBox._innerSets).toBe(1);expect(draws).toBe(2);
 expect(orbBox.children[0].firstElementChild).toBe(firstHpCanvas);
 expect(orbBox.children[0].title).toContain('regen 0:57');
 // Changing HP fraction redraws only the HP canvas in place.
 syncOrbs(orbBox,[['hp','Hitpoints',45,100],['run','Run energy',80,100]],{name:'Bot'},true);
 expect(orbBox._innerSets).toBe(1);expect(draws).toBe(3);
 expect(orbBox.children[0].lastElementChild.textContent).toBe('45');
});

test('partyCard displays em dash for unknown run energy and dashboard CSS enforces worldmap/titlebar/narrow HUD invariants',()=>{
 const code=shell.slice(shell.indexOf('  const PK_GOAL='),shell.indexOf('  function worldPanel(){'));
 const card=new Function('S','E','safeName','itemStats','wildLevel','pvpState','Date',`${healthSource}${code};return partyCard;`)
  ({bots:[]},String,String,{},()=>0,()=>null,{now:()=>1_000_000});
 expect(card({name:'Scout',inWorld:true,combat:80,skills:[]})).toContain('Run <b>—</b>');
 expect(card({name:'Scout',inWorld:true,combat:80,runEnergy:42,skills:[]})).toContain('Run <b>42%</b>');

 const shellCss=readFileSync(new URL('./client-shell.css',import.meta.url),'utf8');
 const opsCss=readFileSync(new URL('./operations.css',import.meta.url),'utf8');
 expect(shellCss).toContain('.game-hud.worldmap-open .game-minimap.ready');
 expect(shellCss).toContain('.game-hud.hud-narrow .game-opponent');
 expect(shellCss).toContain('.game-hud.hud-narrow .game-places');
 expect(shellCss).toContain('.game-hud.hud-narrow .chat-toggle');
 expect(opsCss).toContain('.client-title .focus+[hidden]+:not([hidden])');
 expect(opsCss).toContain('grid-template-columns:minmax(0,1fr)');
 expect(opsCss).toContain('.fl-icon i{position:absolute;right:0;bottom:0;');
});

test('rivalsPanel preserves ironman scope and renders ironmanSummaryBox standings and #1 gap',()=>{
 const code=shell.slice(shell.indexOf('  function rivalsPanel('),shell.indexOf('  // Overtake planner:'));
 const makePanel=(S:any,mode:string,board='Overall')=>new Function('S','window','E','safeName','nf','age','boardTime','whereIs','overtakeBox','LIVE_ROSTER',`let hiscoresMode='${mode}',rivalBoard='${board}';${code};return rivalsPanel();`)
  (S,{atlasLiveRoster:()=>false},String,String,String,()=>'1m',(t:number)=>`${Math.round(t*0.4)}s`,()=>'Lumbridge',()=>'<div class="ot"></div>',{players:[]});
 const leadLvl=makePanel({ironmanRivals:[
  {board:'Overall',at:1,ours:{rank:1,name:'MoreHaggis',level:1200,ticks:1000},rows:[{rank:1,name:'MoreHaggis',level:1200,ticks:1000,fleet:true},{rank:2,name:'RivalA',level:1150,ticks:900}]},
  {board:'Mining',at:1,ours:{rank:3,name:'MoreHaggis',level:80,ticks:500},rows:[{rank:1,name:'RivalB',level:99,ticks:400}]},
 ]},'ironman','Overall');
 expect(leadLvl).toContain('Overall · Iron Man');
 expect(leadLvl).toContain('#1 on 1/2 · Ranked 2/2');
 expect(leadLvl).toContain('Leading #2 RivalA by +50 lvl');
 expect(leadLvl).not.toContain('class="ot"');

 const leadTime=makePanel({ironmanRivals:[
  {board:'Mining',at:1,ours:{rank:1,name:'MoreHaggis',level:99,ticks:1000},rows:[{rank:1,name:'MoreHaggis',level:99,ticks:1000,fleet:true},{rank:2,name:'RivalA',level:99,ticks:1100}]},
 ]},'ironman','Mining');
 expect(leadTime).toContain('Leading #2 RivalA by 40s');

 const behindLvl=makePanel({ironmanRivals:[
  {board:'Mining',at:1,ours:{rank:2,name:'MoreHaggis',level:85,ticks:1000},rows:[{rank:1,name:'RivalA',level:99,ticks:900},{rank:2,name:'MoreHaggis',level:85,ticks:1000,fleet:true}]},
 ]},'ironman','Mining');
 expect(behindLvl).toContain('-14 lvl behind #1 RivalA');

 const behindTime=makePanel({ironmanRivals:[
  {board:'Mining',at:1,ours:{rank:2,name:'MoreHaggis',level:99,ticks:1250},rows:[{rank:1,name:'RivalA',level:99,ticks:1000},{rank:2,name:'MoreHaggis',level:99,ticks:1250,fleet:true}]},
 ]},'ironman','Mining');
 expect(behindTime).toContain('+100s behind #1 RivalA');

 const unranked=makePanel({ironmanRivals:[
  {board:'Slayer',at:1,ours:null,rows:[{rank:1,name:'RivalA',level:72,ticks:2000}]},
 ]},'ironman','Slayer');
 expect(unranked).toContain('#1 on 0/1 · Ranked 0/1');
 expect(unranked).toContain('Not in top 10 · #1 is RivalA (lvl 72)');

 // Partial b.ours (rank/name only, without level/ticks) must never claim "Level with #1".
 const partialOurs=makePanel({ironmanRivals:[
  {board:'Mining',at:1,ours:{rank:2,name:'DemoIron'},rows:[{rank:1,name:'RivalA',level:99,ticks:900}]},
 ]},'ironman','Mining');
 expect(partialOurs).toContain('Ranked #2 DemoIron · #1 is RivalA (lvl 99)');
 expect(partialOurs).not.toContain('Level with #1');

 const partialFirst=makePanel({ironmanRivals:[
  {board:'Mining',at:1,ours:{rank:1,name:'DemoIron'},rows:[{rank:1,name:'RivalA',level:99,ticks:900},{rank:2,name:'RivalB',level:95,ticks:1000}]},
 ]},'ironman','Mining');
 expect(partialFirst).toContain('Holding #1 ahead of #2 RivalB');
 expect(partialFirst).not.toContain('Tied at #1');

 // All-players mode still uses overtakeBox and never renders ironmanSummaryBox.
 const allMode=makePanel({rivals:[{board:'Mining',at:1,ours:null,rows:[{rank:1,name:'RivalA',level:99,ticks:900}]}]},'all','Mining');
 expect(allMode).toContain('class="ot"');
 expect(allMode).not.toContain('Iron Man standings');
});

test('Skill Calculator shows rev-289 Slayer Master unlock thresholds for Slayer',()=>{
 const code=shell.slice(shell.indexOf('  // Skill Calculator (RuneLite\'s)'),shell.indexOf("  const XP_STORE='atlas-xp-baselines';"));
 require('./xp-tracker.js');const X=(globalThis as any).atlasXp;
 const t=new Function('window','asset','fetch','E','icon','nf','dur','skillEntry',`${code};return {calcBox,set:(s,t,a)=>{calcSkill=s;calcTarget=t;skillActions=a;}};`)({atlasXp:X},(n:string)=>n,()=>new Promise(()=>{}),String,(n:string)=>`[${n}]`,(n:number)=>String(n),(ms:number)=>Math.round(ms/60000)+'m',(list:any[],n:string)=>list?.find((s:any)=>s.name===n));
 t.set('Slayer',50,{slayer:[]});
 expect(t.calcBox({combat:10,skills:[{name:'Slayer',xp:X.xpForLevel(1)}]},null)).toContain('Slayer Master: <b>Turael</b> (Burthorpe) · next: Mazchna at 20 cmb');
 expect(t.calcBox({combat:20,skills:[{name:'Slayer',xp:X.xpForLevel(1)}]},null)).toContain('Slayer Master: <b>Mazchna</b> (Canifis) · next: Vannaka at 40 cmb');
 expect(t.calcBox({combat:40,skills:[{name:'Slayer',xp:X.xpForLevel(1)}]},null)).toContain('Slayer Master: <b>Vannaka</b> (Edgeville Dungeon) · next: Chaeldar at 70 cmb');
 expect(t.calcBox({combat:70,skills:[{name:'Slayer',xp:X.xpForLevel(1)}]},null)).toContain('Slayer Master: <b>Chaeldar</b> (Zanaris) · next: Duradel at 100 cmb');
 expect(t.calcBox({combat:100,skills:[{name:'Slayer',xp:X.xpForLevel(1)}]},null)).toContain('Slayer Master: <b>Duradel</b> (Shilo Village) · highest unlocked');
 expect(t.calcBox({combat:100,skills:[{name:'Slayer',xp:X.xpForLevel(50)}]},null)).toContain('Slayer Master: <b>Duradel</b> (Shilo Village) · highest unlocked');
 expect(t.calcBox({skills:[{name:'Slayer',xp:X.xpForLevel(20)}]},null)).toContain('Slayer Master: Turael–Duradel (combat level not reported)');
});

test('lookupCard formats board time from time, ticks fallback, or em dash without undefined',()=>{
 const code=shell.slice(shell.indexOf('  function lookupCard(l){'),shell.indexOf('  function refreshWorldLookup(){'));
 const render=(l:any)=>new Function('window','S','Date','E','safeName','nf','age','whereIs','skills','skillEntry','skillFile','asset','icon','l',`${code};return lookupCard(l);`)
  ({atlasLiveRoster:()=>false},{now:100_000,bots:[]},{now:()=>100_000},String,String,String,()=>'1m',()=>'Lumbridge',['Attack','Defence','Strength'],()=>null,String,String,()=>'',l);
 const html=render({name:'Zezima',rows:[
  {board:'Attack',rank:1,level:99,time:'12m 34s'},
  {board:'Defence',rank:2,level:90,ticks:9150},
  {board:'Strength',rank:3,level:80},
 ]});
 expect(html).toContain('Time: 12m 34s');
 expect(html).toContain('Time: 1h 1m');
 expect(html).toContain('Time: —');
 expect(html).not.toContain('Time: undefined');
});

test('lookupCard prints no markup that a hiscore answer holds',()=>{
 const code=shell.slice(shell.indexOf('  function lookupCard(l){'),shell.indexOf('  function refreshWorldLookup(){'));
 const escape=(v:any)=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),bad='<img src=x onerror="alert(1)">';
 const html=new Function('window','S','Date','E','safeName','nf','age','whereIs','skills','skillEntry','skillFile','asset','icon','l',`${code};return lookupCard(l);`)
  ({atlasLiveRoster:()=>false},{now:100_000,bots:[]},{now:()=>100_000},escape,String,(n:any)=>String(Number(n||0)),()=>'1m',()=>bad,['Attack'],()=>null,String,String,()=>'',
   {name:bad,online:true,combat:bad,note:bad,ironman:{reason:bad},rows:['Attack','Overall','Quest Points'].map(board=>({board,rank:bad,level:bad,time:bad}))});
 expect(html).toContain('hs-grid');
 expect(html).not.toContain('<img src=x');
});

test('lookupCard precomputes fleet bestBySkill (including Runecraft and legacy Stat18) and enriches unofficial imBadge tooltip',()=>{
 const code=shell.slice(shell.indexOf('  function lookupCard(l){'),shell.indexOf('  function refreshWorldLookup(){'));
 const render=(l:any,bots:any[])=>new Function('window','S','Date','E','safeName','nf','age','whereIs','skills','skillEntry','skillFile','asset','icon','l',`${code};return lookupCard(l);`)
  ({atlasLiveRoster:()=>false},{now:100_000,bots},{now:()=>100_000},String,String,String,()=>'1m',()=>'Lumbridge',['Attack','Runecraft','Slayer'],()=>null,String,String,()=>'',l);
 const html=render({
  name:'DemoRival',
  ironman:{ironman:false,reason:'ground_pickup',pvpXp:120,shopAdvantageGp:500},
  rows:[
   {board:'Attack',rank:1,level:90,time:'10m 0s'},
   {board:'Runecraft',rank:2,level:50,time:'5m 0s'},
   {board:'Slayer',rank:3,level:10,time:'2m 0s'},
  ],
 },[
  {name:'BotA',practice:false,reserved:false,skills:[{name:'Attack',level:80},{name:'Runecrafting',level:60},{name:'Stat18',level:1,currentLevel:1,xp:0}]},
  {name:'BotPrac',practice:true,reserved:false,skills:[{name:'Attack',level:99}]},
 ]);
 expect(html).toContain('hs-ahead');
 expect(html).toContain('Our best: 80 (BotA)');
 expect(html).toContain('Our best: 60 (BotA)');
 expect(html).toContain('Our best: 1 (BotA)');
 expect(html).toContain('Unofficial Iron Man: ground_pickup · PvP XP 120 · shop +500 gp');
});

test('GEAR_LADDERS includes the ring ladder with Ring of charos and SLAYER_GUIDE covers dustdevil alias',()=>{
 const ladderBlock=shell.slice(shell.indexOf('  const GEAR_LADDERS=['),shell.indexOf('  function mergedTierSkills('));
 const ladders=new Function(`${ladderBlock};return GEAR_LADDERS;`)() as any[];
 const ring=ladders.find(l=>l.id==='ring');
 expect(ring).toBeDefined();
 expect(ring.items.map((i:any)=>i.id)).toEqual([2550,2552,2570,2572,4202]);
 expect(ring.items.find((i:any)=>i.id===2552).also).toEqual([2554,2556,2558,2560,2562,2564,2566]);
 expect(ring.items.find((i:any)=>i.id===4202)).toMatchObject({name:'Ring of charos',quest:'Creature of Fenkenstrain',slot:12});
 expect(shell).toContain("'dustdevil':[65,'Facemask']");
});

test('the pack is one Tab stop, and the arrow keys move between its slots',()=>{
 const code=shell.slice(shell.indexOf("  // The pack is one Tab stop."),shell.indexOf("  window.addEventListener('keydown',e=>{\n    if(document.querySelector?.('dialog[open]')"));
 let handler:any;const cells:any[]=Array.from({length:28},(_,i)=>({tabIndex:i?-1:0,focused:false,focus(){this.focused=true;}}));
 const grid={children:cells};for(const c of cells)c.parentElement=grid;
 new Function('hud',code)({addEventListener:(_type:string,f:any)=>{handler=f;}});
 const press=(cell:any,key:string)=>{const e:any={key,prevented:false,target:{closest:()=>cell},preventDefault(){this.prevented=true;},stopPropagation(){}};handler(e);return e.prevented;};
 expect(press(cells[0],'ArrowRight')).toBe(true);expect(press(cells[1],'ArrowDown')).toBe(true);
 expect(cells[5].focused).toBe(true);expect(cells.filter(c=>c.tabIndex===0)).toEqual([cells[5]]);
 // The edge of the pack and every other key stay with the page.
 expect(press(cells[0],'ArrowUp')).toBe(false);expect(press(cells[5],'Enter')).toBe(false);
});

test('each icon of the column has a name, and the race stands first',()=>{
 const code=shell.slice(shell.indexOf('  const plugins=[['),shell.indexOf("  const fallback='<svg"));
 const {plugins,RAIL_LAST}=new Function(code+';return {plugins,RAIL_LAST};')();
 expect(plugins[0]).toEqual(['race','Race']);expect(plugins.every(([,name]:string[])=>name!.length>1)).toBe(true);
 expect(RAIL_LAST.every((id:string)=>plugins.some(([key]:string[])=>key===id))).toBe(true);
});
