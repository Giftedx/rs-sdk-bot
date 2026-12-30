import {expect,test} from 'bun:test';
import './race.js';
import {publicRace} from './publish-relay';
import {RELOG_PENALTY_TICKS} from '../core/src/relog-cost';
const race=(globalThis as any).atlasRace;
const run=(over={})=>({account:'DeadHaggis',state:'playing',note:null,clock:1000,stage:{row:'x',title:'Runecraft: fire Yanille',detail:'long label',place:73,of:79,ticks:50,planned:200,idlePct:4},next:['Slayer to 99'],
 splits:[{id:'attack',label:'Attack',state:'done',ticks:900,delta:-40,rank:1,leader:{name:'a',ticks:900,done:true}},{id:'runecraft',label:'Runecraft',state:'next',ticks:1150,delta:30,rank:null,leader:null},{id:'slayer',label:'Slayer',state:'open',ticks:null,delta:null,rank:null,leader:null}],
 done:1,open:2,score:5000,delta:-200,...over});
const state=(...runs:any[])=>({world:{tickMs:400},splits:{at:10_000,snapshotAt:null,best:{account:'MoreHaggis',score:5200,times:{}},finished:[{account:'MoreHaggis',score:5200,times:{}}],runs}});

test('the panel shows the chosen run, else the first run, with every split and both colours',()=>{
 const s=state(run(),run({account:'NotHaggis',clock:77}));
 const html=race.html(s,'someone else');
 expect(html).toContain('data-race-ticks="1000"');
 expect(html).toContain('Runecraft: fire Yanille');expect(html).toContain('stage 73/79');expect(html).toContain('width:25.0%');
 expect(html.match(/<li class="rc-split/g)).toHaveLength(3);
 expect(html).toContain('<em class="ahead">−40</em>');expect(html).toContain('<em class="behind">+30</em>');
 expect(html.indexOf('DeadHaggis <small>forecast')).toBeLessThan(html.lastIndexOf('MoreHaggis'));
 expect(race.html(s,'nothaggis')).toContain('data-race-ticks="77"');
});
test('a stage over its plan says by how much, and a held run gives its reason',()=>{
 const html=race.html(state(run({state:'held',note:'owner pause',stage:{...run().stage,ticks:260}})));
 expect(html).toContain('60 over the usual');expect(html).toContain('owner pause');expect(html).toContain('width:100.0%');
});
test('the stage bar and ticks cross the planned finish together between reads',()=>{
 const s=state(run({stage:{...run().stage,ticks:199}}));
 const bar={dataset:{},className:'rc-bar',firstElementChild:{style:{width:''}},label:'',setAttribute(_:string,value:string){this.label=value;}};
 const status={innerHTML:''};
 const root={querySelectorAll:(q:string)=>q==='[data-race-stage]'?[{querySelector:(sel:string)=>sel==='.rc-bar'?bar:status}]:[]};
 race.tick(root,s,'DeadHaggis',10_800);
 expect(bar.firstElementChild.style.width).toBe('100.0%');
 expect(bar.className).toBe('rc-bar over');expect(status.innerHTML).toContain('1 over the usual');
});
test('a long stage line wraps and does not push the panel out of its pane',async()=>{
 const css=await Bun.file(new URL('./race.css',import.meta.url)).text(),rule=(selector:string)=>css.split(/\r?\n/).find(line=>line.startsWith(selector+' {'))??'';
 // A grid column without a floor of 0 grows to its longest line, and the pane then cuts the right side of every row.
 for(const grid of ['.rc-page','.rc-stage'])expect(rule(grid)).toContain('grid-template-columns: minmax(0, 1fr)');
 expect(css).not.toContain('.rc-stage-foot span { white-space: nowrap; }');
});
test('the stage says how long it still takes, and the panel names the playing time to the next board, Overall and the last board',()=>{
 const open=(id:string,ticks:number|null)=>({id,label:id,state:'open',ticks,delta:null,rank:null,leader:null}),splits=[open('slayer',9_000),open('prayer',7_300),open('overall',109_000),open('questpoints',151_000),open('agility',null),open('late',900),{...open('attack',9_999),state:'done'}];
 const html=race.html(state(run({splits})));
 // 150 of the stage's 200 ticks are left: 60 seconds.
 expect(html).toContain(' of 200 ticks, 1 min left</span>');
 // From two hours on the forecast is no better than the hour. A board with no forecast, or with one that has passed, has no time.
 expect(html).toContain('<span>To go</span><b>prayer 42 min</b><b>overall 12 h</b><b>the end 17 h</b></div>');
 expect(race.html(state(run({splits:[open('overall',1_020)]})))).toContain('<span>To go</span><b>overall 1 min</b></div>');
 expect(race.html(state(run({splits:[open('overall',null)]})))).not.toContain('To go');
 // A stage over its plan has no time left to name.
 expect(race.html(state(run({stage:{...run().stage,ticks:260}})))).not.toContain('min left');
});
test('the panel names the rows that cost the run the most, the worst first, and what our own best play adds up to',()=>{
 const row=(title:string,ticks:number,best:number,open:number)=>({row:title,title,ticks,best,bestBy:'<i>Best',open,cost:(ticks-best)*open});
 const s:any=state(run({lost:[row('Smithing <b>',7807,6836,10),...['a','b','c','d','e'].map(t=>row(t,1100,1000,5))]}));s.splits.gold={ticks:266586,rows:{}};
 const html=race.html(s);
 expect(html).toContain('Where the ticks went');expect(html).toContain('Smithing &lt;b&gt;<small>971 ticks over &lt;i&gt;Best, 10 boards open</small></span><b>+9,710</b><i style="width:100.0%"></i>');
 expect(html).toContain('<b>+500</b><i style="width:5.1%"></i>');expect(html.match(/ticks over/g)).toHaveLength(5);
 expect(html).toContain('Our best pass of each row, all together: 266,586 ticks. This run heads for 1,150.');
 expect(race.html(state(run()))).not.toContain('Where the ticks went');
});
test('a held run shows the words of its stop file, not its path',()=>{
 const html=race.html(state(run({state:'held',note:'stop file .practice/stop-X.held: "claude: repair the <shop> first"'})));
 expect(html).toContain('>claude: repair the &lt;shop&gt; first</p>');expect(html).toContain('title="stop file .practice/stop-X.held:');
});
test('the panel says if the run takes Overall from rank 1, and the finish and the time to beat',()=>{
 const splits=[{id:'overall',label:'Overall',state:'open',ticks:276503,delta:null,rank:null,leader:null}];
 const s:any=state(run({toBeat:-4356,splits}));s.splits.target={name:'<b>rival',ticks:280859};
 const html=race.html(s);
 expect(html).toContain('<strong class="ahead">4,356</strong><span>ahead of rank 1, forecast</span></div><p class="rc-goal" data-race-say="goal">279,859 left to take rank 1, &lt;b&gt;rival 280,859</p>');expect(html).toContain('<b>276,503</b>');
 // The flag of rank 1 stands on the Overall lane, on the same axis as the clock.
 expect(html).toContain('<i class="rc-flag" style="left:99.01%">');
 s.splits.runs.push(run({account:'NotHaggis',toBeat:9}));expect(race.html(s)).toContain('<em class="behind">9 behind</em>');
 expect(race.lines(s,'NotHaggis')).toContainEqual(['Overall','9 behind']);
 s.splits.target=null;expect(race.html(s)).not.toContain('rc-flag');
});
test('a lead that is smaller than the usual miss of the forecast is too close to call, until Overall is done',()=>{
 const overall=(state:string)=>[{id:'overall',label:'Overall',state,ticks:276503,delta:null,rank:null,leader:null}];
 const of=(over:any)=>{const s:any=state(run({toBeat:-4356,splits:overall('open'),...over}));s.splits.target={name:'rival',ticks:280859};return s;};
 expect(race.html(of({miss:5300}))).toContain('<strong class="">4,356</strong><span>ahead of rank 1, forecast</span><span>too close to call</span>');expect(race.lines(of({miss:5300}),'DeadHaggis')).toContainEqual(['Overall','too close to call']);
 expect(race.html(of({miss:900}))).toContain('<strong class="ahead">4,356</strong><span>ahead of rank 1, forecast</span><span>give or take 900</span>');
 expect(race.html(of({miss:5300,splits:overall('done')}))).toContain('<strong class="ahead">4,356</strong><span>ahead of rank 1</span><span>rank 1 rival 280,859</span></div></div>');
 const track=(over:any)=>race.trackHtml(race.trackModel(of(over),'DeadHaggis'));
 expect(track({miss:5300})).toContain('too close to call: forecast 276,503, give or take 5,300');expect(track({miss:900})).not.toContain('too close to call');
});
test('the run that holds rank 1 is set against rank 2, on the card, in the news and on the track',()=>{
 const done=(state:string,rank:number|null)=>[{id:'overall',label:'Overall',state,ticks:249136,delta:-41389,rank,leader:{name:'deadhaggis',ticks:249136,done:true}},{id:'questpoints',label:'Quest Points',state:'open',ticks:267340,delta:null,rank:null,leader:null}];
 const of=(second:any,over:any={})=>{const s:any=state(run({clock:250_000,toBeat:-31723,splits:done('done',1),...over}));s.splits.target={name:'deadhaggis',ticks:249136};s.splits.second=second;return s;};
 const next={name:'<i>next',ticks:280859},html=race.html(of(next));
 expect(html).toContain('<strong class="ahead">Rank 1</strong><span>31,723 ahead of rank 2</span><span>rank 2 &lt;i&gt;next 280,859</span></div></div>');
 expect(html).toContain('rank 1 on the Iron Man board');expect(html).not.toContain('board leader');expect(html).not.toContain('0 ahead');
 const track=(s:any)=>race.trackHtml(race.trackModel(s,'DeadHaggis'));
 expect(track(of(next))).toContain('<small>Overall against rank 2, &lt;i&gt;next</small><strong class="ahead">31,723 ahead</strong><small title="rank 2 &lt;i&gt;next 280,859">finished at 249,136, rank 1</small>');
 // No other account has finished Overall: the rank stands alone.
 const alone=of(null,{toBeat:null});
 expect(race.html(alone)).toContain('<strong class="ahead">Rank 1</strong><span>on Overall</span></div></div>');
 expect(track(alone)).toContain('<small>Overall</small><strong class="ahead">Rank 1</strong><small>finished at 249,136</small>');
 // A visitor's file names no account: there the finish of the run tells. An old file has no rank 2.
 const visit=(over:any)=>({world:{tickMs:400},hosted:{at:10_000,kind:'public'},race:{...publicRace(of(next).splits),...over}});
 expect(race.html(visit({}))).toContain('<strong class="ahead">Rank 1</strong><span>31,723 ahead of rank 2</span><span>rank 2 at 280,859</span>');
 expect(race.html(visit({second:undefined}))).toContain('<strong class="ahead">Rank 1</strong><span>on Overall</span></div></div>');
 expect(race.html(visit({target:280859}))).toContain('<strong class="ahead">31,723</strong><span>ahead of rank 1</span><span>rank 1 at 280,859</span>');
});
test('the page never prints a name or a note as HTML',()=>{
 const bad='<img src=x onerror=1>',s=run().stage;
 const html=race.html(state(run({account:bad,note:bad,next:[bad],stage:{...s,title:bad,detail:'"'+bad},splits:[{...run().splits[0],id:bad,label:bad}]})));
 expect(html).not.toContain('<img src=x');expect(html).toContain('title="&quot;&lt;img');
});
test('no data, no run and no stage each have their own words',()=>{
 expect(race.html(null)).toContain('No race data yet');
 const none=race.html({splits:{at:10_000,finished:[],runs:[]}});expect(none).toContain('No run is in play');expect(none).toContain('The next run shows here when it starts.');
 expect(race.html(state(run({stage:null})))).toContain('Between two stages');
 expect(race.html(state(run({stage:null,state:'done'})))).not.toContain('Between two stages');expect(race.html(state(run({stage:null,state:'done'})))).toContain('All 3 boards done');
 expect(race.html(state(run({stage:null,state:'done'})))).not.toContain('forecast</small>');expect(race.html(state(run()))).toContain('forecast</small>');
 expect(race.has(null)).toBe(false);expect(race.has(state())).toBe(true);
 expect(race.playing(state(run({state:'held'}),run({account:'NotHaggis'})))).toBe('NotHaggis');expect(race.playing(state(run({state:'held'})))).toBe(null);
});
test('the clock runs on in the world only, and stops a minute after the last read',()=>{
 const r=run();
 expect(race.running(1000,r,10_000,14_000,400)).toBe(1010);
 expect(race.running(1000,r,10_000,9_000,400)).toBe(1000);
 expect(race.running(1000,r,10_000,1e9,400)).toBe(1150);
 expect(race.running(1000,{...r,state:'offline'},10_000,14_000,400)).toBe(1000);
 const el={dataset:{raceTicks:'1000'},textContent:''};
 const line:any={dataset:{raceEnd:'2020'},style:{setProperty(k:string,v:string){line[k]=v;}}},of={dataset:{raceTicks:'50',raceOf:' / 200'},textContent:''};
 const words=['left','take','goal','played'].map(raceSay=>({dataset:{raceSay},textContent:''})),s:any=state(r);s.splits.target={name:'rival',ticks:1500};
 const tick=(now:number)=>race.tick({querySelectorAll:(q:string)=>({'[data-race-ticks]':[el,of],'[data-race-end]':[line],'[data-race-say]':words})[q]},s,'DeadHaggis',now);
 tick(14_000);
 expect(el.textContent).toBe('1,010');expect(of.textContent).toBe('60 / 200');expect(line['--now']).toBe('50.00%');
 expect(words.map(w=>w.textContent)).toEqual(['490','left to take rank 1','490 left to take rank 1, rival 1,500','ticks played, 7 min']);
 s.splits.target.ticks=1005;tick(14_000);
 expect(words.map(w=>w.textContent).slice(0,3)).toEqual(['5','too late to take rank 1','5 too late to take rank 1, rival 1,005']);
});

// ---- the clock follows the world ----
const SEC=1000,memory=()=>({accounts:new Map()});
const roster=(at:number,...names:string[])=>({at,players:[...names,'Other'].map(n=>[n,3200,3200,0,50])});
/** The state that the server read at `at`, for the owner or, through the publisher, for a visitor. */
const read=(at:number,over:any,owner=true):any=>{const s:any=state(run(over));s.splits.at=at;return owner?s:{world:s.world,race:publicRace(s.splits),hosted:{at,kind:'public'}};};
/** The board clock on the page at `now`. */
const shown=(s:any,now:number)=>{const el={dataset:{raceClock:'DeadHaggis'},textContent:''};race.tick({querySelectorAll:(q:string)=>q==='[data-race-clock]'?[el]:[]},s,'DeadHaggis',now+(s.clockOffset||0));return Number(el.textContent.replace(/\D/g,''));};

test('a roster decides who plays: the four cases of a file and a roster, for the owner and for a visitor',()=>{
 for(const [file,here,owner,visitor]of[['playing',true,'playing','playing'],['playing',false,'offline','waiting'],['offline',true,'playing','playing'],['offline',false,'offline','waiting'],
  ['held',true,'playing','playing'],['held',false,'held','waiting'],['done',true,'done','done'],['done',false,'done','done']]as const)for(const who of[true,false]){
  const s=read(10*SEC,{state:file},who),out=race.follow(s,here?roster(20*SEC,'deadhaggis'):roster(20*SEC),21*SEC,memory());
  expect([file,here,who,race.find(out,'DeadHaggis').state]).toEqual([file,here,who,who?owner:visitor]);
  // The state that came in stays as it is: the next roster starts from it again.
  expect(race.find(s,'DeadHaggis').state).toBe(who?file:publicRace(state(run({state:file})).splits as any).runs[0]!.state);
 }
});
test('with an old roster the newer word of the file stands, and with none too',()=>{
 for(const here of[true,false])for(const file of['playing','offline'])expect(race.find(race.follow(read(100*SEC,{state:file}),here?roster(10*SEC,'DeadHaggis'):roster(10*SEC),110*SEC,memory()),'DeadHaggis').state).toBe(file);
 expect(race.find(race.follow(read(100*SEC,{state:'playing'}),null,110*SEC,memory()),'DeadHaggis').state).toBe('playing');
 // An account that left after the read is still gone when the feed breaks off.
 const m=memory(),s=read(10*SEC,{state:'playing'});race.follow(s,roster(20*SEC),20*SEC,m);
 expect(race.find(race.follow(s,null,300*SEC,m),'DeadHaggis').state).toBe('offline');
 const none={bots:[]};expect(race.follow(none,roster(1),1)).toBe(none);expect(race.follow(null,null,1)).toBe(null);
});
test('an account that plays the whole time has its true clock, however old the file is when the page opens',()=>{
 for(const age of[20,60,300,590]){
  // The first roster comes 10 s after the page opens, then one each 4 s.
  const T=1000*SEC,s=read(T-age*SEC,{clock:145_000},false),m=memory(),real=(t:number)=>Math.floor(145_000+(t-T+age*SEC)/400);
  expect([age,shown(race.follow(s,null,T,m),T)]).toEqual([age,real(T)]);
  for(let t=T+10*SEC;t<=T+90*SEC;t+=4*SEC)expect([age,shown(race.follow(s,roster(t,'DeadHaggis'),t,m),t+SEC)]).toEqual([age,real(t+SEC)]);
 }
});
test('the clock stops at the first roster without the account, and a login costs six ticks',()=>{
 const T=1000*SEC,s=read(T-8*MIN,{clock:135_000},false),m=memory(),word=(x:any)=>race.find(x,'DeadHaggis').state;
 const first=race.follow(s,roster(T,'DeadHaggis'),T,m);
 expect(word(first)).toBe('playing');expect(shown(first,T)).toBe(136_200);expect(shown(first,T+4*SEC)).toBe(136_210);
 const gone=race.follow(s,roster(T+4*SEC),T+4*SEC,m);
 expect(word(gone)).toBe('waiting');expect(shown(gone,T+4*SEC)).toBe(136_210);
 // It stands for as long as no roster holds the account, and also when the feed breaks off then.
 expect(shown(race.follow(s,roster(T+60*SEC),T+60*SEC,m),T+63*SEC)).toBe(136_210);expect(word(race.follow(s,null,T+200*SEC,m))).toBe('waiting');
 const back=race.follow(s,roster(T+204*SEC,'DeadHaggis'),T+204*SEC,m);
 expect(word(back)).toBe('playing');expect(shown(back,T+204*SEC)).toBe(136_210+RELOG_PENALTY_TICKS);expect(shown(back,T+208*SEC)).toBe(136_220+RELOG_PENALTY_TICKS);
 // The first roster of a page can lack the account: the number that the page showed stands.
 const n=memory(),late=race.follow(s,roster(T),T,n);
 expect(word(late)).toBe('waiting');expect(shown(late,T+30*SEC)).toBe(136_200);
 expect(shown(race.follow(s,roster(T+30*SEC,'DeadHaggis'),T+30*SEC,n),T+30*SEC)).toBe(136_200+RELOG_PENALTY_TICKS);
});
test('with no roster the clock of a file runs on: 15 minutes for a visitor, a minute for the owner',()=>{
 for(const [owner,most]of[[true,150],[false,2250]]as const)for(const [ms,ticks]of[[30*SEC,75],[60*SEC,150],[14*MIN,2100],[40*MIN,6000]]as const){
  const s=read(0,{clock:1000},owner),out=race.follow(s,null,ms,memory());
  expect(shown(out,ms)).toBe(1000+Math.min(ticks,most));expect(race.find(out,'DeadHaggis').state).toBe('playing');
  // The state that came in, before a roster could say something, shows the same.
  expect(shown(s,ms)).toBe(1000+Math.min(ticks,most));
 }
});
test('a file that waits and a roster that holds the account show one login, and none for a clock that has not started',()=>{
 for(const [clock,login]of[[900,RELOG_PENALTY_TICKS],[0,0]]as const)
  expect(shown(race.follow(read(10*SEC,{state:'offline',clock}),roster(200*SEC,'DeadHaggis'),200*SEC,memory()),204*SEC)).toBe(clock+login+10);
});
test('a new file counts from its own read, so what the page saw before it is not counted twice',()=>{
 const m=memory(),old=read(0,{clock:1000},false);
 for(let t=0;t<=120*SEC;t+=4*SEC)race.follow(old,roster(t,'DeadHaggis'),t,m);
 expect(shown(race.follow(old,null,120*SEC,m),120*SEC)).toBe(1300);
 // The read of a file that arrives a minute later.
 expect(shown(race.follow(read(60*SEC,{clock:1150},false),null,120*SEC,m),120*SEC)).toBe(1300);
 expect(shown(race.follow(read(60*SEC,{clock:1120},false),null,120*SEC,m),120*SEC)).toBe(1270);
});
test('when the feed breaks off the clock runs on for its time, stands there, and goes on with the feed',()=>{
 const m=memory(),s=read(100*SEC,{clock:1000});
 expect(shown(race.follow(s,null,101*SEC,m),101*SEC)).toBe(1002);
 const seen=race.follow(s,roster(110*SEC,'DeadHaggis'),110*SEC,m);expect(shown(seen,110*SEC)).toBe(1025);
 expect(shown(race.follow(s,null,140*SEC,m),140*SEC)).toBe(1100);expect(shown(race.follow(s,null,300*SEC,m),300*SEC)).toBe(1175);
 expect(shown(race.follow(s,roster(302*SEC,'DeadHaggis'),302*SEC,m),302*SEC)).toBe(1175);
 // A roster alone holds the clock as long as a file does, and no number steps back when that time is over.
 const n=memory(),file=read(100*SEC,{clock:1000,state:'offline'});race.follow(file,roster(110*SEC,'DeadHaggis'),110*SEC,n);
 for(const [t,ticks]of[[110,1006],[150,1106],[170,1156],[300,1156]]as const)expect(shown(race.follow(file,null,t*SEC,n),t*SEC)).toBe(ticks);
});
test('many short sessions leave the clock of the page at the clock of the account',()=>{
 // Ten sessions of 50 s with 14 s between them, and a roster each 4 s. The account pays its ticks and 6 for each relog.
 const m=memory(),s=read(0,{clock:5000},false),inWorld=(t:number)=>t%(64*SEC)<50*SEC;let last=0;
 for(let t=0;t<=640*SEC;t+=4*SEC){
  const clock=shown(race.follow(s,inWorld(t)?roster(t,'DeadHaggis'):roster(t),t,m),t),stays=Math.floor(t/(64*SEC)),real=5000+stays*(125+RELOG_PENALTY_TICKS)+Math.min(125,t%(64*SEC)/400);
  expect(clock).toBeGreaterThanOrEqual(last);last=clock;
  // A roster can be 10 ticks late for a login and for a logout.
  expect(Math.abs(clock-real)).toBeLessThanOrEqual(10*(stays+1));
 }
 // Each logout here is 2 s before the roster that shows it.
 expect(last).toBe(5000+10*(125+5+RELOG_PENALTY_TICKS));
});
test('a clock of this computer that is wrong changes no count',()=>{
 const off=3_600_000,m=memory(),s={...read(1000*SEC+off,{clock:1000}),clockOffset:off};
 race.follow(s,roster(1010*SEC,'DeadHaggis'),1010*SEC,m);expect(shown(race.follow(s,roster(1020*SEC,'DeadHaggis'),1020*SEC,m),1022*SEC)).toBe(1055);
});
test('a display space in a roster matches the separator of the account',()=>{
 expect(race.find(race.follow(read(10*SEC,{account:'Dead_Haggis',state:'offline'}),{at:11*SEC,players:[['dead\u00a0haggis',1,2,0,3]]},11*SEC,memory()),'Dead_Haggis').state).toBe('playing');
});

test('the overlay lines are for a run account only',()=>{
 expect(race.lines(state(run()),'deadhaggis')).toEqual([['Stage','Runecraft: fire Yanille'],['Stage ticks','50 / 200',50,' / 200'],['Board clock','1,000',1000,''],['Boards','1 / 3']]);
 expect(race.lines(state(run()),'Other')).toEqual([]);
});

test('old numbers show their age, and a file that cannot be read is named',()=>{
 const s:any=state(run());
 expect(race.html({...s,now:s.splits.at+60_000})).not.toContain('rc-note');
 expect(race.html({...s,now:s.splits.at+300_000})).toContain('These numbers are 5 min old');
 expect(race.html({...s,now:s.splits.at+9*3_600_000})).toContain('9 h old');
 s.splits.faults=['NotHaggis is not shown: <b>state.json</b>'];
 const html=race.html(s);
 expect(html).toContain('NotHaggis is not shown: &lt;b&gt;');expect(html.indexOf('rc-note')).toBeLessThan(html.indexOf('rc-head'));
 expect(race.has({splits:{runs:[],finished:[],faults:['x']}})).toBe(true);
});

// ---- the race track ----
const split=(id:string,ticks:number|null,state='open',over={})=>({id,label:id,state,ticks,delta:null,rank:null,leader:null,...over});
const trackState=(over:any={}):any=>({world:{tickMs:400},splits:{at:10_000,snapshotAt:null,target:{name:'rival',ticks:290},best:{account:'Best',score:0,times:{}},faults:[],
 runs:[run({account:'Live',state:'playing',clock:100,splits:[split('attack',40,'done',{leader:{name:'lead',ticks:20,done:true},rank:2}),split('overall',280),split('slayer',90)],...over.run})],
 finished:over.finished??[{account:'Best',score:600,times:{attack:50,overall:300,slayer:250}},{account:'Other',score:700,times:{attack:30,overall:320,slayer:350}}]}});
/** A stand-in for the dialog: trackFrame reads and writes only these. */
const fakeView=(m:any)=>{const parts:any={},lanes=m.ids.map((id:string)=>({dataset:{lane:id}}));
 return {parts,lanes,style:{setProperty(k:string,v:string){parts[k]=v;}},querySelectorAll:()=>lanes,querySelector(q:string){const key=q.replace(/^\[data-rt="|"\]$/g,'');return parts[key]??={textContent:'',className:'',style:{}};}};};
const frame=(m:any,clock:number,live=false,age=0)=>{const view=fakeView(m);race.trackFrame(view,m,clock,live,age);return view;};

test('a completed run keeps its finish while the hiscores are unavailable',()=>{
 const s={race:{at:1,target:null,runs:[],best:{account:'Champion',times:{overall:200,attack:100}}}};
 const html=race.html(s);
 expect(html).toContain('Overall finish');expect(html).not.toMatch(/rank [12]|NaN|undefined/i);
 expect(race.trackHtml(race.trackModel(s))).toContain('Overall finish');
});
test('a forecast equal to the record still races rank 1',()=>{
 const s={race:{at:1,target:200,second:300,runs:[{account:'Runner',state:'playing',clock:100,times:{overall:null,attack:100},forecast:{ticks:200,miss:10}}]}};
 expect(race.trackModel(s).first.rank).toBe(1);
 expect(race.html(s)).toContain('level with rank 1');
});
test('only a confirmed finish stops a live board when its forecast passes',()=>{
 const m=race.trackModel(trackState(),'Live'),now=frame(m,110,true);
 expect(now.parts.score.textContent).toBe('260');expect(now.parts.gap.textContent).toBe('10 ahead');
 expect(frame(m,110.8,true).parts.score.textContent).toBe('260');
 expect(now.lanes.map((l:any)=>l.dataset.state)).toEqual(['done','open','open']);
 expect(frame(m,110).parts.score.textContent).toBe('250');
});
test('a direct link to a single new run at zero has a finite axis',()=>{
 const s=trackState({run:{clock:0,splits:[split('overall',null)]},finished:[]});
 s.splits.target=null;
 const m=race.trackModel(s);
 expect(m.end).toBeGreaterThan(0);expect(race.trackHtml(m)).not.toContain('NaN');
 expect(race.html(s)).not.toContain('data-op="race-track"');
});
test('the open filter keeps the full score and returns to all boards at the finish',()=>{
 const s=state(run()),open=race.html(s,'DeadHaggis',true);
 expect(open).toContain('aria-pressed="true"');expect(open).toContain('1 of 3 done');
 expect(open).not.toContain('Attack is complete');expect(open).toContain('Runecraft: forecast');
 expect(open).toContain('Slayer is open');expect(open).toContain('5,000');
 expect(race.html(s)).toContain('Attack is complete');
 const done=state(run({state:'done',open:0,done:1,splits:[run().splits[0]]}));
 expect(race.html(done,'DeadHaggis',true)).toContain('Attack is complete');
});
test('replay stops once per confirmed finish, including ties, and skips forecasts',()=>{
 const m=race.trackModel(trackState({run:{splits:[split('attack',40,'done'),split('slayer',40,'done'),split('magic',85,'done'),split('overall',130)]}}));
 expect(m.stops).toEqual([40,85]);
 expect(race.trackModel(trackState(),'Best').stops).toEqual([50,250,300]);
});
test('the lanes run in the order of their finish, and an open board never ends before the clock',()=>{
 const m=race.trackModel(trackState(),'live');
 expect(m.ids).toEqual(['attack','slayer','overall']);expect(m.run.times.slayer).toBe(100);
 expect(m.rival.name).toBe('Best');expect(m.end).toBeGreaterThanOrEqual(300);
 expect(race.trackModel(trackState(),'Live','Other').rival.name).toBe('Other');
 // The reader's run is never its own rival, and an unknown name falls back.
 expect(race.trackModel(trackState(),'Best','Best').rival.name).toBe('Other');
 expect(race.trackModel(trackState(),'nobody','nobody').run.name).toBe('Live');
});
test('the score is the sum of the lanes, and each open board adds one for each tick',()=>{
 const m=race.trackModel(trackState(),'Live'),now=frame(m,100,true);
 expect(now.parts.score.textContent).toBe('240');expect(now.parts.open.textContent).toBe('+2 a tick: 2 boards burn');
 expect(now.parts.when.textContent).toBe('Clock, in the world');expect(now.lanes.map((l:any)=>l.dataset.state)).toEqual(['done','open','open']);
 // Best at clock 100: attack 50 and two open boards, 250 in all.
 expect(now.parts.gap.textContent).toBe('10 ahead');expect(now.parts.gap.className).toBe('ahead');
 const then=frame(m,30);expect(then.parts.when.textContent).toBe('Clock, back then');expect(then.parts.score.textContent).toBe('90');expect(then.parts.open.textContent).toBe('+3 a tick: 3 boards burn');
 const end=frame(m,300);expect(end.parts.when.textContent).toBe('Clock, forecast');expect(end.parts.open.textContent).toBe('all boards done');
 expect(end.lanes.map((l:any)=>l.dataset.state)).toEqual(['done','will','will']);expect(end.parts.score.textContent).toBe('420');
});
test('the gap line meets the score gap at each corner',()=>{
 const m=race.trackModel(trackState(),'Live');
 for(const [clock,gap] of m.curve){const v=frame(m,clock);expect(v.parts.gap.textContent).toBe(gap===0?'level':Math.abs(gap)+(gap<0?' ahead':' behind'));}
 expect(m.curve.at(-1)[1]).toBe(420-600);
});
test('the best of all runs takes the best finish of each board and no forecast',()=>{
 const m=race.trackModel(trackState(),'Live','Best of all runs');
 expect(m.rival.times).toEqual({attack:30,overall:300,slayer:250});expect(m.rival.by).toEqual({attack:'Other',overall:'Best',slayer:'Best'});
 // Each lane names the run that holds its best time.
 expect(race.trackHtml(m)).toContain('10 behind Other (30)');
});
test('the race track prints names as text, and stands with one run and with none',()=>{
 const bad='<img src=x onerror=1>',s=trackState({run:{account:bad}});s.splits.finished[0].account=bad+'2';s.splits.target.name=bad;s.splits.runs[0].splits[0].leader.name=bad;
 const m=race.trackModel(s,bad),html=race.trackHtml(m)+race.html(s,bad);
 expect(html).not.toContain('<img src=x');expect(html).toContain('data-op="race-track"');
 const alone=race.trackModel(trackState({finished:[]}),'Live');
 expect(alone.rival).toBe(null);expect(race.trackHtml(alone)).toContain('Overall against rank 1');expect(frame(alone,100,true).parts.score.textContent).toBe('240');
 expect(race.trackModel({splits:{runs:[],finished:[]}},'x')).toBe(null);expect(race.trackModel(null,'x')).toBe(null);
});
test('an open board with no forecast has no rope, and a finished run has no flame to wait for',()=>{
 const m=race.trackModel(trackState({run:{splits:[split('attack',40,'done'),split('slayer',null)]}}),'Live'),lanes=race.trackHtml(m).split('<li ').slice(1);
 expect(lanes[0]).toContain('data-lane="attack"');expect(lanes[0]).toContain('rt-rope');expect(lanes[1]).toContain('data-lane="slayer"');expect(lanes[1]).not.toContain('rt-rope');
});

// ---- the news of the race ----
test('a board that closes is news once, and the first look of a visitor is not',()=>{
 const before=trackState(),first=race.news(before,{});
 expect(first.items).toEqual([]);expect(first.known.Live).toEqual(['attack']);expect(first.known.Best).toEqual(['attack','overall','slayer']);
 const after=trackState({run:{splits:[split('attack',40,'done'),split('overall',280),split('slayer',90,'done',{delta:-160})],open:1}}),next=race.news(after,first.known);
 expect(next.items).toHaveLength(1);expect(next.items[0]).toMatchObject({account:'Live',open:1,over:false});
 expect(race.newsText(next.items[0],false)).toBe('slayer is done at 90, 160 ahead of Best. 1 board still runs.');
 expect(race.newsText(next.items[0],true)).toBe('Since your last visit slayer is done. 1 board still runs.');
 expect(race.news(after,next.known).items).toEqual([]);
 // A late hiscore row can open a board again for a moment. It gives no second news.
 expect(race.news(after,race.news(before,next.known).known).items).toEqual([]);
});
test('the Overall news compares with rank 1, and a run that left the live list still tells its end',()=>{
 const known=race.news(trackState(),{}).known;
 const gold=trackState({run:{toBeat:-10,splits:[split('attack',40,'done'),split('overall',280,'done'),split('slayer',90)],open:1}});
 expect(race.newsText(race.news(gold,known).items[0],false)).toBe('overall is done at 280, 10 ahead of rank 1. 1 board still runs.');
 const over=trackState({finished:[{account:'Best',score:600,times:{attack:50,overall:300,slayer:250}},{account:'Live',score:410,times:{attack:40,overall:280,slayer:90}}]});over.splits.runs=[];
 const [end]=race.news(over,known).items;
 expect(end).toMatchObject({account:'Live',over:true,score:410});expect(race.newsText(end,true)).toBe('All 22 boards are done. The score is 410, place 1 of 2 runs.');
});
test('the lane of a board flashes after its news, in the panel and on the race track',()=>{
 const s=trackState({run:{account:'Flash'}}),m=race.trackModel(s,'Flash');
 expect(race.html(s,'Flash')).not.toContain(' fresh');
 race.flash({account:'Flash',boards:[{id:'attack'}]});
 expect(race.html(s,'Flash').match(/ fresh"/g)).toHaveLength(1);expect(race.trackHtml(m).match(/ fresh"/g)).toHaveLength(1);
});

// ---- the race of a visitor ----
// The private race of a run with 22 boards goes through the publisher, so the page draws exactly what travels.
const IDS=Object.keys(publicRace(state().splits as any).best!.times),bestTimes=Object.fromEntries(IDS.map((id,i)=>[id,1000+i*100]));
const visitor=(over:any={},closed=['attack','slayer'],race:any={})=>({now:10_000,world:{tickMs:400},race:publicRace({at:10_000,snapshotAt:null,target:{name:'SecretRival',ticks:4000},best:{account:'Best',score:1,times:bestTimes},finished:[],faults:['SecretFault'],
 runs:[{...run(over),clock:900,...over,splits:IDS.map((id,i)=>split(id,closed.includes(id)?500+i:id==='overall'?over.finish??null:9000+i,closed.includes(id)?'done':'open'))}],...race} as any)});
const noHoles=(html:string)=>expect(html).not.toMatch(/undefined|NaN|null|Infinity|\[object|—|Secret|forecast/);

test('a visitor sees the clock, the closed boards and our best run, and no part that needs private data',()=>{
 const s=visitor(),html=race.html(s,'DeadHaggis');
 noHoles(html);
 expect(html).not.toMatch(/<(strong|b|em|span|p)[^>]*><\/\1>/);
 expect(html).toContain('data-race-ticks="900"');expect(html).toContain('+20 a tick, 20 boards open');expect(html).toContain('2 of 22 done, against Best');
 expect(html.match(/<li class="rc-split/g)).toHaveLength(22);expect(html.match(/<li class="rc-split done/g)).toHaveLength(2);
 // Closed boards first in the order that they closed, then the open boards by name, each with the ticks left to our best run.
 expect([...html.matchAll(/<li class="rc-split \w+" title="([\w ]+?) is/g)].map(m=>m[1]).slice(0,4)).toEqual(['Attack','Slayer','Agility','Cooking']);
 expect(html).toContain('<em class="ahead">−599</em><b>501</b>');expect(html).toContain('<em class="rc-left" data-race-to="2700">1,800 to Best</em></li>');
 expect(html).toContain('<strong data-race-say="left">3,100</strong><span data-race-say="take">left to take rank 1</span><span>rank 1 at 4,000</span>');
 expect(html).toContain('Our best run');expect(html).toContain('<span>Best</span><b>45,100</b>');
 // No stage card, no score of an open run, and no list of all runs.
 for(const part of ['rc-stage','rc-sum','All runs','place '])expect(html).not.toContain(part);
 expect(race.has(s)).toBe(true);expect(race.playing(s)).toBe('DeadHaggis');expect(race.lines(s,'DeadHaggis')).toEqual([['Board clock','900',900,''],['Boards','2 / 22']]);
 expect(race.rowText(s,'deadhaggis')).toBe('Racing: 2 of 22 boards · 900 ticks');expect(race.rowText(s,'Other')).toBe('');
});
test('a visitor reads if the run takes Overall from rank 1, how sure that is, and the ticks that are left for it',()=>{
 // `finish` is the Overall forecast of the run. Rank 1 stands at 4,000 and the clock at 900.
 const html=(over:any,closed?:string[])=>race.html(visitor({finish:3500,miss:100,...over},closed),'DeadHaggis');
 const winning=html({});
 expect(winning).not.toMatch(/undefined|NaN|null|Secret/);
 expect(winning).toContain('<strong class="ahead">500</strong><span>ahead of rank 1, forecast</span><span>give or take 100</span></div>');
 expect(winning).toContain('<p class="rc-goal" data-race-say="goal">3,100 left to take rank 1 at 4,000</p>');
 expect(html({finish:4500})).toContain('<strong class="behind">500</strong><span>behind rank 1, forecast</span>');
 expect(html({miss:501})).toContain('<strong class="">500</strong><span>ahead of rank 1, forecast</span><span>too close to call</span>');
 expect(html({miss:null})).toContain('<span>ahead of rank 1, forecast</span></div>');
 // Overall names its forecast. Each other open board says only that it is open.
 const rows=[...winning.matchAll(/<li class="rc-split open" title="([^"]+)"/g)].map(m=>m[1]!);
 expect(rows.filter(t=>t.includes('forecast'))).toEqual(['Overall is open\nBest finished it at 1,000\nforecast finish at 3,500 ticks']);expect(rows).toHaveLength(20);
 // A finish that is made is no forecast.
 const made=html({},['attack','overall']);expect(made).not.toContain('forecast');expect(made).not.toContain('rc-goal');expect(made).toContain('<span>ahead of rank 1</span><span>rank 1 at 4,000</span>');
});
test('the words of the head card move with the clock',()=>{
 const say=(key:string)=>({dataset:{raceSay:key},textContent:''}),words=['played','left','take','goal'].map(say);
 const at=(over:any)=>{race.tick({querySelectorAll:(q:string)=>q==='[data-race-say]'?words:[]},visitor(over),'x',10_000);return words.map(w=>w.textContent);};
 expect(at({finish:3500})).toEqual(['ticks played, 6 min','3,100','left to take rank 1','3,100 left to take rank 1 at 4,000']);
 expect(at({finish:3500,clock:4600,state:'offline'})).toEqual(['ticks played, 31 min','600','too late to take rank 1','600 too late to take rank 1 at 4,000']);
});
// The hosted page reads a file that can be 10 minutes old.
const late=(ms:number,over:any={})=>({...visitor(over),now:10_000+ms,hosted:{at:12_000,kind:'public'},hostedAge:ms-2_000});
const MIN=60_000;
test('the card says where the account is and how old the numbers are, and after 15 minutes the panel says it first',()=>{
 expect(race.html(late(MIN),'x')).toContain('<span>in the world</span></div>');expect(race.html(late(MIN),'x')).not.toContain('min old');
 const some=race.html(late(8*MIN),'x');
 noHoles(some);expect(some).toContain('<span>in the world</span></div>');expect(some).toContain('<span>data 8 min old</span></div>');expect(some).not.toContain('rc-note');
 expect(race.html(late(16*MIN),'x')).toContain('These numbers are 16 min old.');
 // A late file keeps its own `now`: only the age of the file tells how late it is.
 expect(race.html({...late(40*MIN),now:12_000},'x')).toContain('These numbers are 40 min old.');
 expect(race.html(late(8*MIN,{state:'done'}),'x')).toContain('<span>finished</span>');expect(race.html(late(8*MIN,{state:'done'}),'x')).not.toContain('min old');
 expect(frame(race.trackModel(late(8*MIN),'DeadHaggis'),2100,true,8*MIN).parts.when.textContent).toBe('Clock, data 8 min old');
 expect(frame(race.trackModel(late(MIN),'DeadHaggis'),1050,true,MIN).parts.when.textContent).toBe('Clock, in the world');
 // The clock is live while the page sees the world, however old the file is.
 const seen=race.follow(late(8*MIN),{at:10_000+8*MIN,players:[['DeadHaggis']]},10_000+8*MIN,memory());
 expect(frame(race.trackModel(seen,'DeadHaggis'),2100,true,8*MIN).parts.when.textContent).toBe('Clock, in the world');
});
test('every race number on the page moves with the clock, and a run that stopped gets its true clock at once',()=>{
 const clock={dataset:{raceTicks:'900'},textContent:'900'},to={dataset:{raceTo:'2700'},textContent:'',className:'rc-left'},row={dataset:{raceRow:'DeadHaggis'},textContent:''},card={dataset:{raceClock:'DeadHaggis'},textContent:''};
 const at=(s:any,ms:number)=>{race.tick({querySelectorAll:(q:string)=>({'[data-race-ticks]':[clock],'[data-race-to]':[to],'[data-race-row]':[row],'[data-race-clock]':[card]} as any)[q]??[]},s,'x',10_000+ms);return [clock.textContent,to.textContent,to.className,row.textContent,card.textContent];};
 expect(at(late(MIN),MIN)).toEqual(['1,050','1,650 to Best','rc-left','Racing: 2 of 22 boards · 1,050 ticks','1,050 ticks']);
 expect(at(late(60*MIN),60*MIN)).toEqual(['3,150','450 behind Best','rc-left behind','Racing: 2 of 22 boards · 3,150 ticks','3,150 ticks']);
 clock.dataset.raceTicks='3100';
 expect(at(late(MIN,{clock:3100}),MIN)).toEqual(['3,250','550 behind Best','rc-left behind','Racing: 2 of 22 boards · 3,250 ticks','3,250 ticks']);
 clock.dataset.raceTicks='1500';
 expect(at(late(MIN,{state:'offline',clock:1500}),MIN)).toEqual(['1,500','1,200 to Best','rc-left','Racing: 2 of 22 boards · 1,500 ticks','1,500 ticks']);
});
test('the race track of a visitor stops at the clock and names what our best run did',()=>{
 const m=race.trackModel(visitor(),'DeadHaggis'),html=race.trackHtml(m);
 noHoles(html);
 expect(m.rival.name).toBe('Best');expect(m.known).toBe(false);expect(m.curve.at(-1)[0]).toBe(900);
 for(const lane of html.split('<li ').slice(3))expect(lane).not.toContain('rt-rope');
 expect(html).toContain('Best, our best run');expect(html).toContain('aria-label="Agility is open · Best finished it at 2,700"');
 const now=frame(m,900,true);
 expect(now.parts['gap-end'].textContent).toBe('at this clock');expect(now.parts.left.textContent).toBe('3,100');expect(now.parts['left-say'].textContent).toBe('left to take rank 1');
 expect(Object.entries(now.parts).filter(([,v]:any)=>typeof v==='object').every(([,v]:any)=>!/NaN|undefined/.test(v.textContent))).toBe(true);
 // Our best run is complete, so it has no rival here and still draws.
 const alone=race.trackModel(visitor(),'Best');expect(alone.rival).toBe(null);noHoles(race.trackHtml(alone));
 // With no best run there is no button to a track with one lane set.
 expect(race.html(visitor({},['attack'],{best:null}),'x')).not.toContain('race-track');
});
test('with no run in play our best finished run stays in the panel, against the second best',()=>{
 const ended=(account:string,add:number,more={})=>{const times=Object.fromEntries(IDS.map((id,i)=>[id,1000+i*100+add])) as Record<string,number>;return {account,times,score:Object.values(times).reduce((a,b)=>a+b,0),...more};};
 const won=ended('Winner',0,{lost:[{row:'r',title:'Slayer to 99',ticks:900,best:800,bestBy:'Before',open:3,cost:300}]}),before=ended('Before',50),end=won.times.overall!;
 const rest=(finished:any[],more={})=>({now:10_000,world:{tickMs:400},splits:{at:10_000,snapshotAt:null,target:{name:'winner',ticks:end},second:{name:'rival',ticks:end+300},best:finished[0],finished,runs:[],...more}});
 const html=race.html(rest([won,before]),'someone else');
 expect(html).not.toMatch(/undefined|NaN|null|Infinity|forecast/);
 expect(html).toContain('No run is in play. Our best run stays here until the next one starts.');expect(html).toContain('<b>Winner</b>');
 expect(html).toContain('<strong class="ahead">Rank 1</strong><span>300 ahead of rank 2</span>');expect(html).toContain('place 1 of 2 runs');
 expect(html).toContain('22 of 22 done, against Before');expect(html.match(/<em class="ahead">−50<\/em>/g)).toHaveLength(22);
 expect(html).toContain('Slayer to 99<small>100 ticks over Before, 3 boards open');expect(html).toContain('data-op="race-track"');
 // A run that starts takes the panel, and the finished run goes back to the list.
 const next=race.html(rest([won,before],{runs:[run({account:'Next'})]}),'x');expect(next).toContain('<b>Next</b>');expect(next).not.toContain('No run is in play');
 // One finished run has nothing to stand against.
 const alone=race.html(rest([won]),'x');expect(alone).not.toMatch(/undefined|NaN|null|Infinity/);expect(alone).toContain('22 of 22 done</span>');expect(alone).not.toContain('race-track');
});
test('the race track calls the run with the lowest score our best run, also when it ended a moment ago',()=>{
 const past=(name:string,score:number)=>({account:name,score,times:{attack:score/2,overall:score/2}});
 const done=(score:number)=>({account:'New',state:'done',clock:score/2,splits:['attack','overall'].map(id=>({id,label:id,state:'done',ticks:score/2})),done:2,open:0,score});
 // The hiscores still name the run before: `best` is what the new run was set against.
 const legend=(name:string,against:string,score:number)=>race.trackHtml(race.trackModel({world:{tickMs:400},splits:{at:1,best:past('Old',800),finished:[past('Old',800),past('Older',900)],runs:[done(score)]}},name,against));
 expect(legend('New','Old',700)).not.toContain('our best run');expect(legend('Old','New',700)).toContain('New, our best run');
 expect(legend('New','Old',850)).toContain('Old, our best run');
});
test('a visitor sees a run that waits, a run that is done, and no run at all, in plain words',()=>{
 for(const state of ['held','offline']){const html=race.html(visitor({state,note:'SecretNote'}),'x');noHoles(html);expect(html).toContain('clock stands, 20 open');expect(html).toContain('<span>waiting</span>');}
 const over=visitor({state:'done'},IDS),html=race.html(over,'x');
 noHoles(html);expect(html).toContain('All 22 boards done');expect(html).toContain('ahead of Best');expect(html).toContain('rc-sum');expect(html).toContain('ahead of rank 1</span><span>rank 1 at 4,000</span>');
 expect(html).toContain('<span>Our best run before this one</span>');expect(race.html(visitor(),'x')).toContain('<span>Our best run</span>');
 expect(race.rowText(over,'DeadHaggis')).toBe('Race done: 22 of 22 boards · 900 ticks');
 const none=race.html(visitor({},[],{runs:[]}),'x');noHoles(none);expect(none).toContain('No run is in play. Our best run stays here');expect(none).toContain('<b>Best</b>');
 expect(none).toContain('All 22 boards done');expect(none).toContain('22 of 22 done</span>');expect(none).toContain('rc-sum');
 const bare=visitor({},['attack'],{best:null,target:null});noHoles(race.html(bare,'x'));expect(race.html(bare,'x')).toContain('<b>open</b>');
 expect(race.has(visitor({},[],{runs:[],best:null}))).toBe(false);
 // The owner's own state has a different `race` (the plan of the main account): the panel does not read it.
 expect(race.race({race:{supplies:[],rows:[]}})).toBe(null);
});
test('the news of a visitor gives no place among runs that the page does not show',()=>{
 const known=race.news(visitor({},['attack']),{}).known,[one]=race.news(visitor(),known).items;
 expect(race.newsText(one,false)).toBe('Slayer is done at 519, 2,381 ahead of Best. 20 boards still run.');
 const [end]=race.news(visitor({state:'done'},IDS),known).items;
 expect(end.place).toBe('');expect(race.newsText(end,false)).toBe('All 22 boards are done. The score is 11,231.');
});

test('an account of a finished run still belongs to the race, so its step codes stay out of the chat',()=>{
 const s=state(run());
 expect(race.isRunner(s,'deadhaggis')).toBe(true);expect(race.isRunner(s,'MoreHaggis')).toBe(true);
 expect(race.isRunner(s,'Bankbot')).toBe(false);expect(race.isRunner(null,'MoreHaggis')).toBe(false);expect(race.isRunner(s,null)).toBe(false);
});

test('the stage card says what the run does now, against the usual pace, and what its failed tries lost',()=>{
 const now={task:{name:'hellhounds',left:23,of:60,ticks:1200,usual:5523},last:null,others:0,food:6},stage=(over:any)=>state(run({stage:{...run().stage,...over}}));
 const words=(html:string)=>html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' '),card=(over:any)=>race.html(stage(over));
 expect(words(card({now}))).toContain('Now hellhounds 23/60 left 1,200 of 5,523 ticks alone 6 food');
 expect(card({now})).toContain('data-race-ticks="1200"');expect(card({now})).not.toContain('class="behind" title="The ticks of this task');
 expect(card({now:{...now,task:{...now.task,ticks:5600}}})).toContain('class="behind" title="The ticks of this task');
 expect(words(card({now:{...now,task:{...now.task,left:null,usual:null},others:2,food:0}}))).toContain('Now hellhounds 60 kills 1,200 ticks 2 others near no food');
 expect(words(card({now:{...now,task:null,others:1}}))).toContain('Now 1 other near 6 food');
 expect(words(card({tries:{tries:6,ticks:5011,reason:'no <guam>',open:false}}))).toContain('6 failed tries, 5,011 ticks lost, last: no &lt;guam&gt;');
 for(const none of [card({}),card({now:null,tries:null})]){expect(none).not.toContain('rc-right-now');expect(none).not.toContain('failed tr');}
 // The time left follows the forecast of the row, not its plan.
 expect(words(card({ticks:9000,planned:60_000,forecast:69_000}))).toContain('7 h left');
});
