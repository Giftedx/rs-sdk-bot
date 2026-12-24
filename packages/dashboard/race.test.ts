import {expect,test} from 'bun:test';
import './race.js';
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
test('the panel says if the run takes Overall from rank 1, and the finish and the time to beat',()=>{
 const splits=[{id:'overall',label:'Overall',state:'open',ticks:276503,delta:null,rank:null,leader:null}];
 const s:any=state(run({toBeat:-4356,splits}));s.splits.target={name:'<b>rival',ticks:280859};
 const html=race.html(s);
 expect(html).toContain('<strong class="ahead">4,356 ahead</strong>');expect(html).toContain('276,503');expect(html).toContain('&lt;b&gt;rival <b>280,859</b>');
 expect(html).toContain('<em class="ahead">4,356 ahead</em>');expect(html).toContain('left:100.00%');
 s.splits.runs[0].toBeat=9;expect(race.html(s)).toContain('9 behind');
 expect(race.lines(s,'DeadHaggis')).toContainEqual(['Overall','9 behind']);
 s.splits.target=null;expect(race.html(s)).not.toContain('rc-goal');
});
test('the page never prints a name or a note as HTML',()=>{
 const bad='<img src=x onerror=1>',s=run().stage;
 const html=race.html(state(run({account:bad,note:bad,next:[bad],stage:{...s,title:bad,detail:'"'+bad},splits:[{...run().splits[0],id:bad,label:bad}]})));
 expect(html).not.toContain('<img src=x');expect(html).toContain('title="&quot;&lt;img');
});
test('no data, no run and no stage each have their own words',()=>{
 expect(race.html(null)).toContain('No race data yet');
 expect(race.html(state())).toContain('No run is in play');expect(race.html(state())).toContain('MoreHaggis');
 expect(race.html(state(run({stage:null})))).toContain('Between two stages');
 expect(race.has(null)).toBe(false);expect(race.has(state())).toBe(true);expect(race.playing(state(run({state:'held'})))).toBe(false);
});
test('the clock runs on in the world only, and stops a minute after the last read',()=>{
 const r=run();
 expect(race.running(1000,r,10_000,14_000,400)).toBe(1010);
 expect(race.running(1000,r,10_000,9_000,400)).toBe(1000);
 expect(race.running(1000,r,10_000,1e9,400)).toBe(1150);
 expect(race.running(1000,{...r,state:'offline'},10_000,14_000,400)).toBe(1000);
 const el={dataset:{raceTicks:'1000'},textContent:''};
 race.tick({querySelectorAll:()=>[el]},state(r),'DeadHaggis',14_000);expect(el.textContent).toBe('1,010');
});
test('the overlay lines are for a run account only',()=>{
 expect(race.lines(state(run()),'deadhaggis')).toEqual([['Stage','Runecraft: fire Yanille'],['Stage ticks','50 / 200'],['Board clock','1,000'],['Boards','1 / 3']]);
 expect(race.lines(state(run()),'Other')).toEqual([]);
});

test('old numbers show their age, and a file that cannot be read is named',()=>{
 const s:any=state(run());
 expect(race.html({...s,now:s.splits.at+60_000})).not.toContain('rc-note');
 expect(race.html({...s,now:s.splits.at+300_000})).toContain('These numbers are 5 min old');
 expect(race.html({...s,now:s.splits.at+9*3_600_000})).toContain('9 h old');
 s.splits.faults=['NotHaggis is not shown: <b>state.json</b>'];
 const html=race.html(s);
 expect(html).toContain('NotHaggis is not shown: &lt;b&gt;');expect(html.indexOf('rc-note')).toBeLessThan(html.indexOf('rc-runs'));
 expect(race.has({splits:{runs:[],finished:[],faults:['x']}})).toBe(true);
});
