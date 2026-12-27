/* Command centre over Fleet Brain and observed game state. */
(() => {
 const api=window.atlasClient,app=$('.app'),rail=$('.client-rail'),panel=$('.client-plugin'),body=$('.client-plugin-body');
 const saved=(k,f)=>{try{return JSON.parse(localStorage.getItem('atlas.ops.'+k))??f;}catch{return f;}};
 const save=(k,v)=>{try{localStorage.setItem('atlas.ops.'+k,JSON.stringify(v));}catch{}};
 let meta=null,metaError='',taskFilter='running',taskFilterPicked=false,taskId=null,libraryQuery='',stockQuery='',stockAccount='',stockView='stock',fleetQuery='',fleetFilter='all',activityFilter='live',draft={kind:'override-account',activityId:'',account:'',durationMin:30,reason:''},message='',submitting=false,pendingQueue=saved('pending-queue',null);
 draft={...draft,...saved('draft',{})};
 let stockSort='quantity',stockLimit=80,libraryLimit=40,pluginQuery='',billQuery='',billBatches=1;
 const isOwner=()=>window.atlasOperator?.()??true;
 const badge=(s,label=s)=>`<span class="op-badge ${E(s)}">${E(label)}</span>`;
 const button=(text,action,value='',kind='')=>`<button class="op-button ${kind}" data-op="${action}" data-value="${E(value)}">${E(text)}</button>`;
 const tasks=()=>S?.coordination?.tasks||[],bots=()=>S?.bots?.filter(b=>!b.practice)||[],caps=()=>meta?.capabilities||[];
 // A spectator's panel has no heading: the panel's title bar names it, and the status bar gives the data's age.
 const title=(eyebrow,name,desc,kind='')=>!isOwner()?'':`<div class="op-eyebrow">${E(eyebrow)}<span>${S?E(ago(Math.max(S.now-observedAt(),lateBy())))+' ago':''}</span></div><div class="op-heading ${kind}">${E(name)}</div>${desc?'<p class="op-sub">'+E(desc)+'</p>':''}`;
 // A job in words: who does it, what it does and how far it is. Its id and its chain stand on its own page.
 const JOB_STATE={running:'Runs',pending:'Waits',failed:'Fault',succeeded:'Done'};
 const jobButton=t=>`<button class="op-task" data-op="task" data-value="${E(t.id)}"><div class="op-card-title"><strong>${E(t.account?safeName(t.account):plain(t.capability||t.goal))}</strong>${badge(t.status,JOB_STATE[t.status]||t.status)}</div><p>${E(plain(String(t.detail||t.why||t.capability||t.id).replace(/\s*\(\d+\/h\)$/,'')))}</p><small>${E([t.goal&&t.goal!=='fleet'?plain(t.goal):'',t.finishedAt?'ended '+age(t.finishedAt)+' ago':t.startedAt?'for '+age(t.startedAt):''].filter(Boolean).join(' · '))}</small></button>`;
 // A run of the race waits logged out between two stages: its old status is no fault. The list of needs watches the runs.
 function issues(){return bots().filter(b=>['blocked','failed','died','active-stale','unobserved'].includes(b.operation)&&!(b.operation==='active-stale'&&window.atlasRace?.find(S,b.name)));}
 function page(html){return '<div class="op-page">'+html+'</div>';}
 // A side that has said nothing for 7 days is retired, not late (the rule of LEASE_RETIRED_MS in server/state/results.ts).
 const retiredSide=x=>x.at!=null&&S.now-x.at>=7*864e5;
 // What needs the owner now. The server makes the list and its words (needs-view.ts), so this panel, its icon, the
 // title bar and `bun tools/now.ts` say the same.
 const needList=()=>Array.isArray(S?.needs?.list)?S.needs.list:null;
 const span=ms=>{const s=ms/1000;return s<90?Math.round(s)+' s':s<5400?Math.round(s/60)+' min':s<129600?Math.round(s/3600)+' h':Math.round(s/86400)+' days';};
 const count=(n,one,many=one+'s')=>nf(n)+' '+(n===1?one:many);
 const some=(names,max=3)=>names.slice(0,max).map(safeName).join(', ')+(names.length>max?' +'+(names.length-max):'');
 // The time without new data, 0 while the data is fresh. A late page keeps the last state that it got.
 function lateBy(){if(!S)return 0;const lag=Date.now()+(S.clockOffset||0)-S.now;return S.stateError||lag<=-5000||lag>=10000||typeof connected!=='undefined'&&!connected?Math.max(1000,lag):0;}
 // The first sentence says what is wrong. The rest says what to do.
 function needCard(x,here=''){
  const cut=x.text.search(/\.\s(?=[A-Z])/),what=cut<0?x.text:x.text.slice(0,cut+1),act=cut<0?'':x.text.slice(cut+2);
  return '<div class="op-need"><strong>'+E(what)+'</strong>'+(act?'<p>'+E(act)+'</p>':'')+'<div class="op-actions">'+(pluginNames[x.panel]&&x.panel!==here?button('Open '+pluginNames[x.panel],'open',x.panel):'')+button('Copy the text','copy',x.text)+'</div></div>';
 }
 function needsBlock(){
  const list=needList(),late=lateBy();
  if(!list)return title('What needs me?','Command centre','The list comes with the next data of the server.','op-lead');
  const unread=S.needs.unread||[];
  return title('What needs me?',late&&!list.length?'This list is old.':S.needs.title,'','op-lead')+
   (late?'<div class="op-notice error" role="status">'+(S.stateError?'The server cannot read its files.':'No new data for '+span(late)+'.')+' The list is from before that.</div>':'')+
   list.map(x=>needCard(x)).join('')+(unread.length?'<p class="op-sub">Not checked: '+E(unread.join(', '))+'.</p>':'');
 }
 // The runs in play. A stop file lets a run finish its stage.
 function runLines(){
  const state={playing:'plays',held:'is on hold',offline:'is offline'};
  return (S?.splits?.runs||[]).filter(r=>state[r.state]).slice(0,4).map(r=>{
   const why=/: "(.*)"$/.exec(r.note||'')?.[1]||r.note;
   return '<button class="op-run" data-op="open" data-value="race"><span><b>'+E(safeName(r.account))+'</b> '+state[r.state]+' · '+r.done+' of '+r.splits.length+' boards</span>'+(why?'<small>'+(r.state==='playing'?'Stops after this stage: ':'')+E(why)+'</small>':'')+'</button>';
  }).join('');
 }
 // What is raw stays one click away. The key keeps a part open while the data renews.
 const more=(key,name,note,html)=>'<details class="op-more" data-detail-key="ops-'+key+'"><summary><b>'+name+'</b><span>'+E(note)+'</span></summary><div class="op-more-body">'+html+'</div></details>';
 const fact=(name,note,end='')=>'<div class="op-dependency"><div>'+name+'<div class="op-diag-meta">'+E(note)+'</div></div>'+end+'</div>';
 const accountLink=name=>'<button data-op="account" data-value="'+E(name)+'">'+E(safeName(name))+'</button>';
 function operations(){
  // The world feed shows who is logged in. Without the feed, a fresh status of the worker is the best sign.
  const feed=S?.world?.connected===true,c=S?.coordination||{},cap=S?.capacity,board=S?.scoreboard,all=bots(),playing=all.filter(b=>feed?b.inWorld:b.operation==='observed'),attention=issues(),rec=recoveryRows();
  const wild=S?.wilderness||[],rivals=wild.filter(x=>!x.fleet).length,sides=S?.fleetSides?.sides||[],loops=S?.diagnostics?.failLoops||[],leases=S?.diagnostics?.leases||[];
  // A side is late when its data or its controller went silent. After 7 days it is retired.
  const late=new Map([...sides.filter(x=>x.late&&!retiredSide(x)).map(x=>[x.side,x.at?'data '+span(S.now-x.at)+' old':'no data yet']),...leases.filter(l=>l.stale===true&&!l.retired).map(l=>[l.side,'controller silent for '+span(l.ageMs)])]);
  const retired=new Set([...sides.filter(retiredSide).map(x=>x.side),...leases.filter(l=>l.retired).map(l=>l.side)]),clouds=[...retired].every(s=>s.includes('cloud'))?'cloud ':'';
  // The fleet agent and the swarm. Down: nothing runs it and no stop file of the owner explains that.
  const down=(meta?.controllers||[]).filter(x=>x.state==='down'),run=c.counts?.running,wait=c.counts?.pending,free=cap?.fresh===true&&cap.active!=null&&cap.cap!=null?Math.max(0,cap.cap-cap.active):null;
  // A tile holds a number above 0. A 0 goes into one small line, and a number that is not known stays out.
  const tiles=[],none=[];
  const tile=(n,zero,label,small,op,value,bad)=>{
   if(n==null)return;if(!n){none.push(zero);return;}
   tiles.push('<button class="op-kpi'+(bad?' op-kpi-bad':'')+'" data-op="'+op+'" data-value="'+E(value)+'"><b>'+E(n)+'</b><span>'+E(label)+'</span>'+(small?'<small>'+E(small)+'</small>':'')+'</button>');
  };
  tile(playing.length,'no account plays',playing.length===1?'account plays':'accounts play',some(playing.map(b=>b.name)),'fleet-open',feed?'inworld':'working');
  tile(free==null?null:cap.active+' / '+cap.cap,'','bot slots in use',free+' free'+(cap?.queued?' · '+count(cap.queued,'account waits','accounts wait'):''),'open','machine',free===0);
  tile(cap?.freeGB==null?null:cap.freeGB.toFixed(1)+' GB','','of memory is free',cap?.headroomGB==null?'':cap.headroomGB<0?'a new bot waits for '+(-cap.headroomGB).toFixed(1)+' GB':'new bots can use '+cap.headroomGB.toFixed(1)+' GB','open','machine',cap?.headroomGB<0);
  tile(attention.length,'no account needs attention',attention.length===1?'account needs attention':'accounts need attention',some(attention.map(b=>b.name)),'fleet-open','attention',true);
  tile(rec.length,'no job to recover',rec.length===1?'job needs recovery':'jobs need recovery',recoverySummary(rec),'evidence','recovery',rec.some(r=>r.kind!=='waiting'));
  tile(loops.length,'no job fails at once',loops.length===1?'job fails at once':'jobs fail at once',loops.slice(0,2).map(l=>safeName(l.name)+' '+l.runs+'×').join(' · '),'evidence','loops',true);
  tile(run==null?null:run||wait||0,'no job of Fleet Brain',run?(run===1?'job runs':'jobs run'):wait===1?'job waits':'jobs wait',[run&&wait?wait+' more wait':'',c.fresh===false?'old data':''].filter(Boolean).join(' · '),'jobs-open',run?'running':'pending',c.available&&!c.fresh);
  tile(c.counts?.failed,'no job with a fault',c.counts?.failed===1?'job with a fault':'jobs with a fault','','jobs-open','failed',true);
  tile(wild.length,'nobody in the Wilderness','in the Wilderness',count(rivals,'rival')+' · '+(wild.length-rivals)+' ours','open','world',rivals>0&&rivals<wild.length);
  tile(board?.goals?.version===1?(board.done?0:board.remaining.length):null,'no open goal',board?.remaining?.length===1?'goal is open':'goals are open',board?.quests?.live!=null&&board.quests.total?board.quests.live+' of '+board.quests.total+' quests done':'','open','goals');
  tile(late.size,'no side is late',late.size===1?'side is late':'sides are late',[...late].map(([side,why])=>side+': '+why).join(' · '),'evidence','leases',true);
  tile(meta?.controllers?down.length:null,'no controller is down',down.length===1?'controller is down':'controllers are down',down.map(x=>x.label+(x.seenAt?', seen '+age(x.seenAt)+' ago':'')).join(' · '),'open','machine',true);
  const small=(none.length?none.join(', ').replace(/^./,x=>x.toUpperCase())+'. ':'')+(retired.size?count(retired.size,clouds+'side is',clouds+'sides are')+' retired.':'');
  const brain=meta?.paused?badge('pending','Paused'):meta?.brainRunning===true?badge('running','Running'):meta?.brainRunning===false?badge('failed','Stopped'):'';
  const raw=(attention.length?more('incidents','Stopped accounts',count(attention.length,'account')+' · '+count(incidents().length,'cause'),incidentCards()):'')+
   (rec.length?more('recovery','Job recovery',recoverySummary(rec),recoveryCard(rec)):'')+
   (loops.length?more('loops','Jobs that fail at once',loops.length+' in 2 h',loops.slice(0,6).map(l=>fact(accountLink(l.name),(l.goal?l.goal+' · ':'')+l.error,'<span class="op-late">'+l.runs+'× · '+l.medianSec+' s</span>')).join('')):'')+
   chainsCard(c)+idleBlockersCard(c)+campaignsReadinessCard(c)+leasesCard(leases);
  return page(needsBlock()+((needList()||[]).some(x=>x.id==='memory'||x.id.startsWith('stop:'))?'':startBlock())+runLines()+
   (tiles.length?'<div class="op-kpis">'+tiles.join('')+'</div>':'')+(small?'<p class="op-sub">'+E(small)+'</p>':'')+
   '<div class="op-card"><div class="op-card-title"><strong>Fleet Brain</strong>'+brain+'</div><p>'+(!c.available?'It gives no data yet.':(c.activeChains?count(c.activeChains,'plan is','plans are')+' in work':'No plan is in work')+' for '+count(c.goals??0,'open goal')+'.')+'</p><div class="op-actions">'+button('Give it a job','dispatch','','primary')+(meta?.fleetPaused||meta?.paused?button('Let the bots start again','swarm-resume','','danger'):button('Stop all bots','swarm-pause','','danger'))+'</div></div>'+
   (metaError?'<div class="op-notice error">'+E(metaError)+'</div>':'')+(message?'<div class="op-notice">'+E(message)+'</div>':'')+
   (raw?'<div class="op-eyebrow">Raw evidence</div>'+raw:''));
 }
 // How far each goal is, the race first. goals.ts writes the words; the rows behind a goal stay closed.
 function goals(){
  const list=S?.objectives?.progress||[],lines=text=>(text||'').split('\n').filter(Boolean).map(x=>'<p>'+E(x)+'</p>').join('');
  // Data of the last hour is new enough for a goal. An age that ticks would draw the panel again each second.
  const old=at=>at&&S.now-at>=36e5?span(S.now-at)+' old':'',typed=body.querySelector('.goal-request input')?.value||'';
  return page((list.length?'':title('Project goals','How far are we?','The goals come with the next data of the server.','op-lead'))+list.map((g,i)=>'<section class="op-goal">'+
   (i?'<h3>'+E(g.title)+'</h3><strong>'+E(g.metric)+'</strong>':title(g.title,g.metric,'','op-lead'))+
   (g.share==null?'':'<i class="op-share" style="--share:'+Math.round(g.share*100)+'%"></i>')+lines(g.meta)+
   (g.blocker?'<p><b>Missing:</b> '+E(g.blocker)+'</p>':'')+(g.next?'<p><b>Next:</b> '+E(g.next)+'</p>':'')+
   (g.opens?'<div class="op-actions">'+button('Open '+pluginNames[g.opens],'open',g.opens)+'</div>':'')+
   (g.rows?.length?more('goal-'+i,'Details',count(g.rows.length,'line'),g.rows.map(r=>'<div class="op-fact" title="'+E(r.source)+'"><span>'+E(r.label)+'</span><b class="'+(r.tone||'')+'">'+E([r.value,old(r.at)].filter(Boolean).join(' · '))+'</b></div>').join('')):'')+'</section>').join('')+
   '<form class="goal-request"><input name="text" maxlength="500" placeholder="Tell the agents what you want next" aria-label="New request" value="'+E(typed)+'"><button>Send</button><small>It becomes the next row of research/owner-requests.md.</small></form>');
 }
 // This PC: how much is free, what runs, and what is wrong. The limits are those of the list of needs (needs.ts).
 function machine(){
  const s=S?.sys||{},cap=S?.capacity||{},d=S?.diagnostics||{},loops=d.failLoops||[],known=Number.isFinite,gb=v=>v.toFixed(1)+' GB',wrong=(needList()||[]).filter(x=>x.panel==='machine');
  const line=(label,value,tone='',tip='')=>'<div class="op-fact"'+(tip?' title="'+E(tip)+'"':'')+'><span>'+E(label)+'</span><b class="'+tone+'">'+E(value)+'</b></div>';
  const bar=(label,share,value)=>'<div class="op-gauge"><div class="op-fact"><span>'+label+'</span><b>'+E(value)+'</b></div><i class="op-share" style="--share:'+Math.round(Math.max(0,Math.min(1,share))*100)+'%"></i></div>';
  const groups=procGroups(s.procs),mb=groups.reduce((n,p)=>n+p.mb,0),who=new Map();
  for(const p of s.procs||[])if(p.accounts?.length)who.set(p.script,[...new Set([...(who.get(p.script)||[]),...p.accounts])]);
  const late=S?.swarm?.at&&S.now-S.swarm.at>30000;
  return page(title('What does this PC do?',known(s.freeGB)?gb(s.freeGB)+' is free':'No numbers yet','','op-lead')+wrong.map(x=>needCard(x,'machine')).join('')+
   (known(s.freeGB)&&s.totalGB>0?bar('Memory in use',1-s.freeGB/s.totalGB,gb(s.totalGB-s.freeGB)+' of '+gb(s.totalGB)):'')+(known(s.cpu)?bar('CPU in use',s.cpu/100,Math.round(s.cpu)+'%'):'')+
   '<div>'+(cap.active!=null&&cap.cap!=null?line('Bots',cap.active+' of '+cap.cap+' slots in use'+(cap.fresh===false?' · old data':''),cap.fresh===false?'warn':''):'')+
   (known(cap.headroomGB)?line(cap.headroomGB<0?'A new bot waits for':'New bots can use',gb(Math.abs(cap.headroomGB)),cap.headroomGB<0?'warn':'','Free memory without the part that stays free and the part for bots that start now.'):'')+
   (known(cap.floorGB)?line('Always kept free',gb(cap.floorGB)):'')+(cap.pendingReserveGB>0?line('Kept for bots that start now',gb(cap.pendingReserveGB)):'')+(cap.queued>0?line('Waiting to start',count(cap.queued,'account')):'')+
   (late?line('Fleet controller','last seen '+span(S.now-S.swarm.at)+' ago','warn'):'')+'</div>'+
   (groups.length?'<div><div class="op-eyebrow">What runs<span>'+count(s.procs.length,'program')+' · '+gb(mb/1024)+'</span></div>'+groups.map(p=>line(plain(p.script.replace(/\.[cm]?[jt]s$/,''))+(p.n>1?' ×'+p.n:'')+(who.has(p.script)?' · '+some(who.get(p.script),2):''),p.mb>=1024?gb(p.mb/1024):nf(p.mb)+' MB','',p.script+' · process '+p.pids.join(', '))).join('')+'</div>':'')+
   (loops.length?more('loops','Jobs that fail at once',loops.length+' in 2 h',loops.map(l=>fact(accountLink(l.name),(l.goal?l.goal+' · ':'')+l.error,'<span class="op-late">'+l.runs+'× · '+l.medianSec+' s</span>')).join('')):'')+leasesCard(d.leases||[]));
 }
 function leasesCard(leases){
  if(!leases.length)return '';
  const old=leases.filter(l=>l.retired).length,silent=leases.filter(l=>l.stale&&!l.retired).length,live=leases.filter(l=>l.stale===false).length;
  return more('leases','Controllers of the sides',[live?live+' in use':'',silent?silent+' silent':'',old?old+' retired':''].filter(Boolean).join(' · '),leases.map(l=>fact('<strong>'+E(l.side)+'</strong>',[l.ageMs==null?'':l.stale?'silent for '+span(l.ageMs):'seen '+span(l.ageMs)+' ago',l.host,l.pid&&'process '+l.pid].filter(Boolean).join(' · '),l.stale==null?'':badge(l.retired?'pending':l.stale?'blocked':'succeeded',l.retired?'Retired':l.stale?'Silent':'In use'))).join(''));
 }
 function chainsCard(c){
  const chains=c.chains||[];if(!chains.length)return '';
  return more('chains','Plans of Fleet Brain',(c.fresh?'':'old data · ')+count(chains.length,'plan'),chains.slice(0,8).map(ch=>fact(accountLink(ch.account||'?'),(ch.goal||'fleet')+' · '+(ch.steps?.length>1?ch.steps.slice(0,3).join(' → ')+(ch.steps.length>3?' (+'+(ch.steps.length-3)+')':''):ch.step||''),badge(ch.running&&c.fresh?'running':'pending',ch.running?'Running':'Waits'))).join('')+(chains.length>8?button('All plans','open','jobs'):''));
 }
 // The reasons of Fleet Brain (packages/brain/src) in words. Any other reason shows as it is, without its underscores.
 const IDLE_REASON={paused_owner:'on hold by the owner',campaign_state_staging:'wait for their launch',protected_clock_no_campaign:'keep a fresh clock'};
 function idleBlockersCard(c){
  if(!c?.available)return '';
  const dead=c.lifecycles?.dead||[],holds=c.systemHolds||[],held=c.heldAccounts||[],idle=Object.entries(c.idleReasons||{}),noRoutes=c.noRoutes?.count??0,transfers=c.pendingTransfers?.count??0,faults=c.infraFaults??0;
  const defects=tasks().filter(t=>t.goal==='defect'&&t.status==='failed');
  const reasons=new Map();for(const [account,reason]of idle){const k=String(reason||'no reason given');reasons.set(k,[...reasons.get(k)||[],account]);}
  const note=[defects.length?count(defects.length,'fault'):'',dead.length?dead.length+' dead':'',held.length+holds.length?held.length+holds.length+' held':'',idle.length?idle.length+' idle':'',noRoutes?noRoutes+' with no route':'',transfers?count(transfers,'open transfer'):'',faults?count(faults,'fault')+' of GitHub, the proxy or the game server':''].filter(Boolean).join(' · ');
  if(!note)return '';
  return more('idle','Idle and held accounts',note,[
   ...dead.map(name=>fact('<strong>'+E(safeName(name))+'</strong>','Marked as dead. Fleet Brain gives it no job.',button('Clear dead','clear-dead',name))),
   ...defects.slice(0,6).map(d=>fact('<strong>'+E(d.capability||d.id)+'</strong>',[safeName(d.account||''),d.why].filter(Boolean).join(' · '),d.capability?button('Clear defect','clear-defect',d.capability):'')),
   ...holds.slice(0,6).map(h=>fact('<strong>'+E(safeName(h.account))+'</strong>',h.reason||h.kind,badge('pending',h.kind))),
   ...held.slice(0,6).map(h=>fact('<strong>'+E(safeName(h.account))+'</strong>','Its plan is on hold: '+h.reason,badge('pending','Held'))),
   ...[...reasons].slice(0,6).map(([reason,names])=>fact('<strong>'+names.length+' '+E(IDLE_REASON[reason]||reason.replaceAll('_',' '))+'</strong>',some(names,4))),
  ].join('')||'<p>'+E(note)+'</p>');
 }
 function campaignsReadinessCard(c){
  const list=c?.campaigns||[];if(!list.length)return '';
  const ready=list.filter(cp=>cp.marginMet===true&&cp.rehearsalVerified===true).length;
  return more('campaigns','Specialist runs',ready+' of '+list.length+' ready',list.map(cp=>fact('<strong>'+E(cp.board||cp.id)+' · '+E(safeName(cp.account||''))+'</strong>',[
   cp.rehearsalVerified===true?'practice passed':cp.rehearsalVerified===false?'practice failed':'no practice yet',
   cp.marginMet==null?'margin not checked':(cp.marginMet?'margin reached':'margin too small')+(cp.marginTicks!=null?' ('+nf(cp.marginTicks)+' ticks)':''),
   cp.protectedClock?'fresh clock':'clock not protected',cp.stagingHolder&&'staged by '+safeName(cp.stagingHolder),cp.suppliesCount&&count(cp.suppliesCount,'supply','supplies'),
  ].filter(Boolean).join(' · '),badge(cp.state==='running'?'running':cp.state==='ready'?'succeeded':'pending',cp.state||'staging'))).join(''));
 }
 // Job end states (the swarm job `state`, the text scripts/now.ts counts): exit orphaned (the worker's owner process is
 // gone), blocked after N runs and gave-up after N runs (the supervisor stopped the job), and waiting (the admission rule
 // holds the start). Only enabled jobs count, as in now.ts, and the reserved main account is never listed.
 function recoveryRows(){
  const order={orphaned:0,blocked:1,'gave-up':2,waiting:3},rows=[];
  for(const b of bots()){
   if(b.reserved)continue;
   const j=b.job||b.planJob,state=String(j?.state??'').trim();if(!j||j.enabled===false||!state)continue;
   let kind=null,runs=null,m;
   if(/exit orphaned/i.test(state))kind='orphaned';
   else if((m=/blocked after (\d+) runs?/i.exec(state))){kind='blocked';runs=Number(m[1]);}
   else if((m=/gave[- ]up after (\d+) runs?/i.exec(state))){kind='gave-up';runs=Number(m[1]);}
   else if(/^waiting\b/i.test(state))kind='waiting';
   if(kind)rows.push({name:b.name,kind,runs,state});
  }
  return rows.sort((a,b)=>order[a.kind]-order[b.kind]||String(a.name).localeCompare(String(b.name)));
 }
 const RECOVERY_LABEL={orphaned:'worker gone',blocked:'blocked','gave-up':'gave up',waiting:'waiting'};
 function recoveryDetail(r){
  if(r.kind==='orphaned'){const pid=/owner (\d+)/.exec(r.state)?.[1];return 'The worker process'+(pid?' '+pid:'')+' is gone.';}
  if(r.kind==='blocked'||r.kind==='gave-up')return 'Ended '+(r.kind==='blocked'?'blocked':'as gave-up')+' after '+r.runs+' run'+(r.runs===1?'':'s')+'.';
  return r.state.replace(/^waiting:\s*/i,'');
 }
 function recoverySummary(rows){const n={};for(const r of rows)n[r.kind]=(n[r.kind]||0)+1;return Object.keys(RECOVERY_LABEL).filter(k=>n[k]).map(k=>n[k]+' '+RECOVERY_LABEL[k]).join(' · ');}
 function recoveryCard(rows){
  return rows.slice(0,8).map(r=>fact(accountLink(r.name),recoveryDetail(r),'<span class="'+(r.kind==='waiting'?'op-sub':'op-late')+'">'+E(RECOVERY_LABEL[r.kind])+'</span>')).join('')+(rows.length>8?'<p class="op-sub">+'+(rows.length-8)+' more in Fleet.</p>':'');
 }
 // Why a new bot cannot start now, from the swarm's own admission rule (scripts/swarm.ts admissionDecision):
 // projected free RAM after the startup reserve must stay above the larger of FREE_FLOOR_GB (packages/core/src/memory.ts)
 // and the plan's minFreeGB. capacityState (collection.ts) gives that floor.
 function startBlock(){
  const cap=S?.capacity;
  const line=(text,op,value)=>'<button class="op-block" data-op="'+op+'" data-value="'+E(value)+'"><b>Start blocked</b><span>'+E(text)+'</span></button>';
  if(meta?.fleetPaused)return line('The swarm stop file is set. No bot starts until it is cleared.','open','machine');
  if(!cap||!cap.fresh||!Number.isFinite(cap.headroomGB))return '';
  if(cap.headroomGB<0){
   const big=typeof procGroups==='function'?procGroups(S?.sys?.procs)[0]:null,gib=n=>n.toFixed(1)+' GiB';
   return line((cap.queued?cap.queued+(cap.queued===1?' account waits':' accounts wait')+' for RAM. ':'A new bot waits for RAM. ')+
    gib(cap.freeGB)+' free, floor '+gib(cap.floorGB)+(cap.pendingReserveGB?' plus '+gib(cap.pendingReserveGB)+' startup reserve':'')+': '+gib(-cap.headroomGB)+' short.'+
    (big?' Largest use: '+big.script+(big.n>1?' ×'+big.n:'')+', '+gib(big.mb/1024)+'.':''),'open','machine');
  }
  if(cap.cap!=null&&cap.active!=null&&cap.active>=cap.cap&&cap.queued)return line('All '+cap.cap+' bot slots are in use. '+cap.queued+(cap.queued===1?' account waits':' accounts wait')+' for a slot.','fleet-open','working');
  return '';
 }
 // Accounts that stopped for one cause read as one incident: same state, entry script and job, and the same
 // result text once numbers and the account's own name are masked. A stale account's cause is its side.
 const OP_LABEL={blocked:'blocked',failed:'stopped',died:'died','active-stale':'no status while running',unobserved:'not observed'};
 const STOPPED=new Set(['blocked','failed','died']);
 const jobOf=b=>String(b.goal||'').replace(/\s*\[[^\]]*\]\s*$/,'');
 function incidents(){
  const groups=new Map();
  for(const b of issues()){
   const stopped=STOPPED.has(b.operation),text=stopped?String(b.result||'').replace(/^(ok|fail)\b\s*/,''):'';
   const cause=stopped?text.split(b.name).join('@').replace(/\d+/g,'#').slice(0,300):String(b.side||'local');
   const key=[b.operation,stopped?b.workEntry||'':'',stopped?jobOf(b):'',cause].join('\u0001');
   let g=groups.get(key);
   if(!g)groups.set(key,g={operation:b.operation,stopped,entry:stopped?b.workEntry||'':'',job:stopped?jobOf(b):'',side:b.side||'local',text,bots:[],at:0});
   g.bots.push(b);g.at=Math.max(g.at,Number(b.at)||0);
  }
  if(groups.size){
   const openCounts=new Map();
   for(const t of tasks()){
    if((t.status==='running'||t.status==='pending')&&t.account){
     const k=String(t.account).toLowerCase();
     openCounts.set(k,(openCounts.get(k)||0)+1);
    }
   }
   for(const g of groups.values()){
    let recovering=0;const seen=new Set();
    for(const b of g.bots){const k=String(b.name).toLowerCase();if(!seen.has(k)){seen.add(k);recovering+=openCounts.get(k)||0;}}
    g.recovering=recovering;
   }
  }
  return [...groups.values()].sort((a,b)=>b.bots.length-a.bots.length||b.at-a.at);
 }
 function incidentCards(){
  const list=incidents();if(!list.length)return '';
  const operator=window.atlasOperator?.()??true,shownMax=6;
  const taskIdSet=operator?new Set(tasks().map(t=>t.id)):null;
  return list.slice(0,shownMax).map(g=>{
   const n=g.bots.length,names=g.bots.slice(0,8);
   const tag=!g.stopped?'':g.recovering?badge('running',g.recovering+(g.recovering===1?' recovery job':' recovery jobs')):badge('failed','No recovery job');
   const facts=[g.entry&&E(g.entry.replace(/^scripts\//,'')),g.job&&E(g.job),!g.stopped&&E(g.side+' side'),g.at&&age(g.at)+' ago'].filter(Boolean).join(' · ');
   return '<div class="op-card op-incident"><div class="op-card-title"><strong>'+n+(n===1?' account':' accounts')+' · '+E(OP_LABEL[g.operation]||g.operation)+'</strong>'+tag+'</div>'+
    (g.text?'<p title="'+E(g.text)+'">'+resultSummary(g.text)+'</p>':'')+'<small>'+facts+'</small>'+
    '<div class="op-names">'+names.map(b=>'<button data-op="account" data-value="'+E(b.name)+'">'+E(safeName(b.name))+'</button>').join('')+(n>names.length?'<span>+'+(n-names.length)+' more</span>':'')+'</div>'+
    (operator&&g.job&&taskIdSet.has(g.job)?'<div class="op-actions">'+button('Open job','task',g.job)+'</div>':'')+'</div>';
  }).join('')+(list.length>shownMax?button((list.length-shownMax)+' more causes in the fleet','fleet-open','attention'):'');
 }
 function jobs(){
  const queue=S?.coordination,sum=queue?.counts||{},heading=title('What does Fleet Brain do?',sum.running?count(sum.running,'job runs','jobs run'):sum.pending?count(sum.pending,'job waits','jobs wait'):queue?.available===true?'No job now':'Fleet Brain',[sum.running&&sum.pending?count(sum.pending,'more waits','more wait')+'.':'',sum.failed?count(sum.failed,'job has a fault','jobs have a fault')+'.':queue?.available===true?'No job has a fault.':''].filter(Boolean).join(' '),'op-lead');
  if(queue?.available!==true)return page(heading+'<div class="op-notice" role="status">'+(queue?.available===false?'Its list of jobs cannot be read.':'Its list of jobs comes with the next data…')+'</div>'+(window.atlasOperator?.()??true?button('Give it a job','dispatch','','primary'):''));
  const queueNotice=queue.fresh===false?'<div class="op-notice" role="status">This list is old. It shows the last jobs that Fleet Brain told.</div>':'';
  const selected=tasks().find(t=>t.id===taskId);
  if(selected){const children=tasks().filter(t=>t.dependsOn.includes(selected.id));return page(queueNotice+button('← All jobs','task-back')+title(selected.goal+' / '+selected.kind,selected.capability||selected.id,'')+
   '<div class="op-card-title">'+badge(selected.status)+'<span class="op-sub">'+E(selected.agent||'brain')+'</span></div><div class="op-card"><strong>What it does</strong><p>'+E(selected.why)+'</p></div>'+
   (Array.isArray(selected.steps)&&selected.steps.length>1?'<div class="op-card"><strong>All '+selected.steps.length+' steps</strong><p>'+selected.steps.map((s,i)=>(i+1)+'. '+E(s)).join('<br>')+'</p></div>':'')+
   (selected.detail?'<div class="op-notice '+(selected.status==='failed'?'error':'')+'">'+E(selected.detail)+'</div>':'')+
   '<dl class="op-meta"><dt>Account</dt><dd>'+E(selected.account||selected.participants?.join(', ')||'No account binding')+'</dd><dt>Started</dt><dd>'+(selected.startedAt?E(new Date(selected.startedAt).toLocaleString()):'Not started')+'</dd><dt>Observed</dt><dd>'+(selected.finishedAt?E(new Date(selected.finishedAt).toLocaleString()):'Active')+'</dd><dt>Activity</dt><dd>'+E(selected.capability||'Unbound')+'</dd><dt>Attempts</dt><dd>'+selected.attempts+'</dd><dt>Chain ID</dt><dd>'+E(selected.id)+'</dd></dl>'+
   '<div class="op-eyebrow">It waits for</div>'+((selected.dependsOn||[]).map(id=>{const t=tasks().find(t=>t.id===id);return '<div class="op-dependency"><button data-op="task" data-value="'+E(id)+'">'+E(id)+'</button>'+badge(t?.status||'pending',t?.status||'not in view')+'</div>';}).join('')||'<p class="op-sub">Nothing.</p>')+
   '<div class="op-eyebrow">These jobs wait for it</div>'+(children.map(jobButton).join('')||'<p class="op-sub">None.</p>')+
   '<div class="op-actions">'+(button(selected.status==='failed'?'Clear the fault':selected.account?'Give the account another job':'Give a command','task-followup',selected.id))+button('Copy chain ID','copy',selected.id)+'</div>');}
  // Until the owner picks a filter, an empty Working view opens on the first non-empty one.
  if(!taskFilterPicked&&!tasks().some(t=>t.status===taskFilter))taskFilter=['running','pending','failed','succeeded'].find(s=>tasks().some(t=>t.status===s))||'all';
  const filtered=tasks().filter(t=>taskFilter==='all'||t.status===taskFilter).sort((a,b)=>(b.finishedAt||b.startedAt||b.createdAt||0)-(a.finishedAt||a.startedAt||a.createdAt||0));
  return page(heading+queueNotice+(taskId&&!selected?'<div class="op-notice">This job is not in the list any more.</div>':'')+'<div class="op-filter">'+['running','pending','failed','succeeded','all'].filter(s=>s==='all'||s===taskFilter||(S?.coordination?.counts?.[s]??tasks().filter(t=>t.status===s).length)).map(s=>`<button data-op="job-filter" data-value="${s}" class="${s===taskFilter?'active':''}">${{running:'Run',pending:'Wait',failed:'Faults',succeeded:'Done',all:'All'}[s]} ${s==='all'?tasks().length:S?.coordination?.counts?.[s]??tasks().filter(t=>t.status===s).length}</button>`).join('')+'</div>'+(()=>{const n=S?.coordination?.counts?.[taskFilter],shown=tasks().filter(t=>t.status===taskFilter).length;return n>shown?'<div class="op-notice">Showing the newest '+nf(shown)+' of '+nf(n)+'.</div>':'';})()+(window.atlasOperator?.()??true?button('Give it a job','dispatch','','primary'):'')+(filtered.map(jobButton).join('')||'<div class="op-empty">No jobs in this view.</div>'));
 }
 // The registered scripts, inside the Jobs desk: pick one and the form above takes it.
 function library(){const q=libraryQuery.trim().toLowerCase(),allCaps=caps(),allTasks=tasks(),latestByCap=new Map();for(const t of allTasks){if(!t.capability)continue;const prev=latestByCap.get(t.capability);if(!prev||(t.finishedAt||t.startedAt||0)>(prev.finishedAt||prev.startedAt||0))latestByCap.set(t.capability,t);}const visible=q?allCaps.filter(c=>[c.id,c.goal,c.consumer,c.entry,c.workerId,c.family].filter(Boolean).join(' ').toLowerCase().includes(q)):allCaps;return '<div class="op-eyebrow">Activities · '+allCaps.length+'</div>'+`<input class="op-search" id="op-library-search" aria-label="Find reusable activity" placeholder="Find an activity, skill, worker or family…" value="${E(libraryQuery)}">`+'<div id="op-library-list"><div class="op-sub" role="status">'+visible.length+' of '+allCaps.length+' registered capabilities</div>'+visible.slice(0,libraryLimit).map(c=>{
   const files=c.files||[],checks=c.checks||[],consumer=c.consumer||(c.family&&c.workerId?c.family+' / '+c.workerId:'Fleet Brain'),entry=c.entry||c.workerId||'';
   const latest=latestByCap.get(c.id);return '<article class="op-card" style="margin-bottom:8px"><div class="op-card-title"><strong>'+E(c.id)+'</strong>'+badge(latest?.status==='failed'?'failed':c.trust==='live_proven'?'good':'pending',E(c.trust||c.kind||'catalog'))+'</div><p>'+E(c.goal)+'</p><h4>Worker / family</h4><p>'+E(consumer)+'</p>'+(entry?'<div class="op-path">'+E(entry)+'</div>':'')+(files.length||checks.length?'<details class="op-proof-details" data-detail-key="'+E(c.id)+'"><summary>Files & checks</summary>'+files.map(file=>'<div class="op-proof-file"><code>'+E(file)+'</code>'+button('Copy','copy',file)+'</div>').join('')+checks.map(check=>'<p>'+E(check.phase)+' · '+E(check.id)+' · '+Math.round(check.timeoutMs/1000)+'s limit</p>').join('')+'</details>':'')+'<div class="op-actions">'+button('Use activity','draft-cap',c.id,'primary')+(entry?button('Copy worker','copy',entry):'')+'</div></article>';
  }).join('')+(visible.length>libraryLimit?button('Show '+nf(Math.min(40,visible.length-libraryLimit))+' more','library-more'):'')+(!visible.length?'<p class="op-empty" role="status">No scripts match your search.</p>':'')+'</div>';}
 function transfers(){const fleet=new Set(bots().map(b=>b.name)),flow=(S?.vault?.flow||[]).filter(f=>f.items?.length&&fleet.has(f.from)&&fleet.has(f.to)),groups=new Map();
  for(const f of flow){const k=f.from+'→'+f.to,g=groups.get(k)||{from:f.from,to:f.to,value:0,coins:0,trips:0,last:0,unpriced:0,partial:false,items:new Map()};g.value+=f.value||0;g.coins+=f.coins||0;g.trips+=f.n||1;g.last=Math.max(g.last,f.last||0);g.unpriced+=f.unpriced||0;g.partial=g.partial||f.valueComplete===false||f.unpriced>0;for(const it of f.items){const key=moneyKey(it),item=g.items.get(key)||{...it,count:0};item.count+=it.count;g.items.set(key,item);}groups.set(k,g);}
  const list=[...groups.values()].sort((a,b)=>b.value-a.value);
  return '<p class="op-sub">'+flow.reduce((n,f)=>n+(f.n||1),0)+' transfers between fleet accounts'+(S?.vault?.lastTransferAt?' · last '+age(S.vault.lastTransferAt)+' ago':'')+'</p>'+(list.map(g=>'<div class="op-card" style="margin-bottom:7px"><div class="op-card-title"><strong>'+E(safeName(g.from))+' → '+E(safeName(g.to))+'</strong><strong>'+gp(Math.round(g.value))+(g.partial?' + '+(g.unpriced?nf(g.unpriced):'?')+' unpriced':'')+'</strong></div><p class="op-sub">'+g.trips+' transfer'+(g.trips===1?'':'s')+' · '+nf(g.coins)+' coins'+(g.last?' · last '+age(g.last)+' ago':'')+'</p><p>'+[...g.items.values()].sort((a,b)=>b.count-a.count).slice(0,12).map(i=>E(i.name)+' × '+nf(i.count)).join(' · ')+'</p></div>').join('')||'<div class="op-empty">No transfer between fleet accounts is recorded.</div>');}
 // Best in slot (Supply ledger tab): each slot of the Equipment-board set (server gearTargets) with every account that
 // holds an accepted item in its bank, pack or worn gear. A slot that no account holds shows what it needs. A bank
 // not seen for one hour is marked late.
 function bestInSlot(){
  const targets=S?.economy?.gearTargets||[];if(!targets.length)return '<div class="op-empty">The server sends no Equipment-board set.</div>';
  const idToTargets=new Map(),holdersByTarget=targets.map(()=>[]),useBitmask=targets.length<=31;
  for(let ti=0;ti<targets.length;ti++)for(const id of targets[ti].ids||[]){let list=idToTargets.get(id);if(!list){list=[];idToTargets.set(id,list);}list.push(ti);}
  let unreported=false;
  for(const b of bots()){
   if(b.practice)continue;
   if(b.equipmentObserved===false)unreported=true;
   const places=[['bank',b.bank,b.bankAt],['pack',b.inventory,b.at],['worn',b.equipmentObserved===false?null:b.equipment,b.at]];
   for(let pi=0;pi<3;pi++){
    const [place,list,at]=places[pi];
    if(!Array.isArray(list))continue;
    let seenMask=0,seenSet=null;
    for(let ii=0;ii<list.length;ii++){
     const it=list[ii];if(!it||!(it.count>0))continue;
     const hit=idToTargets.get(it.baseId??it.id);if(!hit)continue;
     for(let hi=0;hi<hit.length;hi++){
      const ti=hit[hi];
      if(useBitmask){const bit=1<<ti;if(seenMask&bit)continue;seenMask|=bit;}
      else{if(!seenSet)seenSet=new Set();if(seenSet.has(ti))continue;seenSet.add(ti);}
      holdersByTarget[ti].push({name:b.name,place,at,item:it.name});
     }
    }
   }
  }
  let held=0;for(let ti=0;ti<holdersByTarget.length;ti++)if(holdersByTarget[ti].length)held++;
  return (unreported?'<div class="op-notice" role="status">Equipment is not reported for some accounts; unreported worn items are excluded.</div>':'')+'<div class="op-kpis"><div class="op-kpi"><b>'+held+' / '+targets.length+'</b><span>slots held by an account</span></div></div>'+targets.map((t,ti)=>{const hs=holdersByTarget[ti];return '<div class="op-card" style="margin-bottom:7px"><div class="op-card-title"><strong>'+icon({id:t.ids[0],name:t.name||t.slot},20)+' '+E(t.slot)+' · '+E(t.name||'item '+t.ids[0])+'</strong><strong class="'+(hs.length?'':'op-late')+'">'+(hs.length?hs.length+' held':'not observed')+'</strong></div>'+(hs.length?hs.map(h=>'<div class="op-dependency"><button data-op="bank-account" data-value="'+E(h.name)+'">'+E(safeName(h.name))+'</button><span>'+E(h.place)+' <small class="'+(h.place==='bank'&&(!h.at||Date.now()-h.at>3_600_000)?'op-late':'op-sub')+'">· '+(h.at?age(h.at)+' old':'never seen')+'</small></span></div>').join(''):'<div class="op-dependency"><span>Needs '+E(t.need)+'</span><span class="op-sub">'+E(t.source)+'</span></div>')+'</div>';}).join('');
 }
 // Collection log (RuneLite's Collection Log window, Supply ledger tab): client-assets/item-list.json lists every
 // tradeable item as [id, name, category] (gen-item-list.ts). The categories run down the side with how many of their
 // items an account holds; the grid lights each held item and greys the others. A search covers every category.
 let itemList=null,itemListError='',logCat='',logQuery='';
 function loadItemList(){if(itemList||itemListError)return;itemListError='loading';fetch('/client-assets/item-list.json').then(r=>r.ok?r.json():Promise.reject(Error('HTTP '+r.status))).then(j=>{itemList=Array.isArray(j)?j:[];itemListError='';renderCurrent(true);},e=>{itemListError=String(e?.message||e);renderCurrent(true);});}
 function heldIds(){const out=new Map();for(const b of bots().filter(b=>!b.practice))for(const list of [b.bank,b.inventory,b.equipmentObserved===false?null:b.equipment])for(const i of Array.isArray(list)?list:[]){const id=i?.baseId??i?.id;if(Number.isInteger(id)&&i.count>0){const h=out.get(id)||new Set();h.add(b.name);out.set(id,h);}}return out;}
 function collectionLog(){
  if(!itemList){loadItemList();return itemListError&&itemListError!=='loading'?'<div class="op-empty">The item list could not be read: '+E(itemListError)+' '+button('Try again','log-retry','')+'</div>':'<p class="op-sub" role="status">Loading the item list…</p>';}
  const held=heldIds(),q=logQuery.trim().toLowerCase(),unreported=bots().some(b=>!b.practice&&b.equipmentObserved===false);
  const catStats=new Map();
  let got=0;
  for(let i=0;i<itemList.length;i++){
   const row=itemList[i],cat=row[2],isHeld=held.has(row[0]);
   let st=catStats.get(cat);
   if(!st){st=[0,0];catStats.set(cat,st);}
   st[1]++;
   if(isHeld){st[0]++;got++;}
  }
  const cats=[...catStats.keys()];
  if(!logCat||!catStats.has(logCat))logCat=cats[0]||'';
  const shown=[];
  let shownHeld=0;
  for(let i=0;i<itemList.length;i++){
   const row=itemList[i];
   if(q?row[1].toLowerCase().includes(q):row[2]===logCat){
    shown.push(row);
    if(held.has(row[0]))shownHeld++;
   }
  }
  return (unreported?'<div class="op-notice" role="status">Equipment is not reported for some accounts; unreported worn items are excluded.</div>':'')+'<div class="op-kpis"><div class="op-kpi"><b>'+nf(got)+' / '+nf(itemList.length)+'</b><span>tradeable items held by an account</span></div></div>'+
   '<input class="op-search" id="op-log-search" aria-label="Find an item in the collection log" placeholder="Find an item…" value="'+E(logQuery)+'">'+
   '<div class="clog"><div class="clog-cats">'+cats.map(c=>{const [h,t]=catStats.get(c);return '<button data-op="log-cat" data-value="'+E(c)+'" class="'+(!q&&c===logCat?'active':'')+(h===t?' clog-done':'')+'"><span>'+E(c)+'</span><small>'+h+'/'+t+'</small></button>';}).join('')+'</div>'+
   '<div class="clog-items" id="op-log-items"><div class="clog-head">'+(q?'Search: '+E(logQuery):E(logCat))+' · '+shownHeld+'/'+shown.length+'</div><div class="clog-grid">'+shown.slice(0,400).map(i=>{const h=held.get(i[0]);return '<span class="clog-item'+(h?'':' clog-missing')+'" title="'+E(i[1]+(h?' · held by '+[...h].slice(0,6).map(safeName).join(', ')+(h.size>6?' and '+(h.size-6)+' more':''):' · not observed in reported holdings'))+'">'+icon({id:i[0],name:i[1]},32)+'</span>';}).join('')+'</div>'+(shown.length>400?'<p class="op-sub">'+nf(shown.length-400)+' more: type to find one.</p>':'')+'</div></div>';
 }
 function moneyPrice(item){
  if(item?.unconfirmed)return null;
  if(typeof window.atlasItemPrice==='function')return window.atlasItemPrice(item);
  const own=(k)=>item&&typeof item==='object'&&Object.hasOwn(item,k),identified=own('baseId')||own('id'),id=own('baseId')?item.baseId:item?.id,name=String(typeof item==='string'?item:item?.name||'').replace(/\s*\(noted\)\s*$/i,'').trim().toLowerCase();
  if(identified)return Number.isSafeInteger(id)&&id>=0?(id===995?{value:1}:S?.economy?.itemPricesById?.[id]??null):null;
  if(name==='coins')return {value:1};
  const economy=S?.economy||{};
  if(Object.hasOwn(economy,'itemPricesByName'))return economy.itemPricesByName?.[name]??null;
  const variants=new Set();
  for(const seen of [...(S?.bots||[]).flatMap(b=>[b.inventory,b.bank,b.equipment].flatMap(list=>list||[])),...(economy.supplies||[])]){
   if(!seen||String(seen.name||'').replace(/\s*\(noted\)\s*$/i,'').trim().toLowerCase()!==name)continue;
   const seenId=Object.hasOwn(seen,'baseId')?seen.baseId:seen.id;
   if(Number.isSafeInteger(seenId)&&seenId>=0)variants.add(seenId);
  }
  if(variants.size>1)return null;
  const legacy=Object.entries(S?.economy?.itemValues||{}).find(([key])=>key.toLowerCase()===name);
  return legacy?{value:legacy[1]}:null;
 }
 function moneyKey(item){
  if(typeof window.atlasPriceKey==='function')return window.atlasPriceKey(item);
  const own=(k)=>item&&typeof item==='object'&&Object.hasOwn(item,k),identified=own('baseId')||own('id'),id=own('baseId')?item.baseId:item?.id,name=String(typeof item==='string'?item:item?.name||'').replace(/\s*\(noted\)\s*$/i,'').trim().toLowerCase();
  return identified?(Number.isSafeInteger(id)&&id>=0?'id:'+id:'invalid:'+name):name==='coins'?'id:995':'name:'+name;
 }
 const stockTabs=()=>'<div class="op-filter">'+[['stock','Stock'],['bis','Best in slot'],['log','Collection log'],['transfers','Transfers'],...((typeof isOwner==='function'?isOwner():false)?[['bill','Supply bill']]:[])].map(([id,label])=>'<button data-op="stock-view" data-value="'+id+'" class="'+(stockView===id?'active':'')+'">'+label+'</button>').join('')+'</div>';
 function supplyBill(){
  const owner=typeof isOwner==='function'?isOwner():false;
  if(!owner)return '<div class="op-empty">Supply-bill tracking is available in the operator view only.</div>';
  const raceSupplies=Array.isArray(S?.race?.supplies)?S.race.supplies:[];
  const extra=(S?.scoreboard?.goals?.collection?.missing||[]).map(m=>({item:m.item,count:Number(m.need)||0,consumer:m.consumer})).filter(m=>m.item&&m.count>0&&!raceSupplies.some(r=>String(r.item||'').toLowerCase()===String(m.item).toLowerCase()));
  const mergedSupplies=[...raceSupplies,...extra];
  const X=typeof window!=='undefined'&&window.atlasXp;
  const calc=X?.supplyBillProgress?X.supplyBillProgress(mergedSupplies,bots(),{batches:billBatches,query:billQuery}):null;
  const rows=calc?calc.items:[],pct=calc?calc.completionPct:0;
  const summary=calc?`<div id="op-bill-summary" class="op-kpis"><div class="op-kpi"><b>${pct.toFixed(1)}%</b><span>bill fulfilled (${calc.batches}× route)</span><small>${calc.fulfilledCount} of ${calc.itemCount} items complete</small></div><div class="op-kpi"><b>${nf(calc.shortageCount)}</b><span>shortage item lines</span><small>${nf(calc.totalShort)} units missing across fleet helpers</small></div></div>`:'<div id="op-bill-summary"></div>';
  const list=!mergedSupplies.length?'<div class="op-empty">The route supply bill has not loaded yet.</div>':!rows.length?'<div class="op-empty">No supply-bill lines match “'+E(billQuery.trim())+'”.</div>':rows.map(r=>'<div class="op-card op-bill-card"><div class="op-card-title"><strong>'+icon(r.itemId?{id:r.itemId,name:r.item}:{name:r.item},20)+' '+E(r.item)+'</strong><strong class="'+(r.short?'op-late':'good')+'">'+nf(r.have)+' / '+nf(r.need)+'</strong></div><div class="op-meter"><i style="width:'+Math.min(100,r.pct).toFixed(1)+'%;background:'+(r.short?'var(--fin-gold)':'var(--fin-good)')+'"></i></div><div class="op-bill-meta"><span>Bank '+nf(r.bankCount)+' · Pack '+nf(r.packCount)+' · Worn '+nf(r.wornCount)+'</span><span>'+(r.short?nf(r.short)+' short ('+r.pct.toFixed(0)+'%)':'Complete (100%)')+'</span></div>'+(r.consumer?'<p class="op-diag-meta">Consumer: '+E(r.consumer)+'</p>':'')+r.owners.slice(0,4).map(o=>'<div class="op-dependency"><button data-op="bank-account" data-value="'+E(o.name)+'">'+E(safeName(o.name))+'</button><span>'+nf(o.count)+'</span></div>').join('')+'</div>').join('');
  return '<div class="op-bill-controls"><label class="stock-sort op-sub">Route batches<input id="op-bill-batches" class="op-search op-bill-batches" type="number" min="1" max="100" value="'+billBatches+'" aria-label="Route batch multiplier"></label><input class="op-search" id="op-bill-search" aria-label="Find route supply" placeholder="Filter supply bill…" value="'+E(billQuery)+'"></div>'+summary+'<div id="op-bill-list">'+list+'</div>';
 }
 function refreshBill(){const fresh=document.createElement('div');fresh.innerHTML=supplyBill();for(const id of ['#op-bill-summary','#op-bill-list']){const next=fresh.querySelector(id);if(next)$('#op-bill-summary')?.closest?$(id)?.replaceWith(next):$(id)?.replaceWith(next);}}
 function stock(){
  if(stockView==='bill')return page(title('Owned stock / supply bill','Supply ledger','Fleet helper holdings against the route supply bill (Main excluded).')+stockTabs()+supplyBill());
  if(stockView==='transfers')return page(title('Owned stock / transfers','Supply ledger','What moved between fleet accounts.')+stockTabs()+transfers());
  if(stockView==='log')return page(title('Owned stock / collection log','Supply ledger','Every tradeable item, by the content folder that defines it. Lit: an account reports it in bank, pack or worn gear. Only reported holdings count.')+stockTabs()+collectionLog());
  if(stockView==='bis')return page(title('Owned stock / best in slot','Supply ledger','The Equipment-board set: one scoring set, not best combat gear. Reported bank, pack and worn holdings.')+stockTabs()+bestInSlot());
  const banked=bots().filter(b=>!b.reserved&&b.bankAt&&Array.isArray(b.bank)),one=stockAccount?bots().find(b=>b.name===stockAccount):null,oneBank=one&&Array.isArray(one.bank)&&one.bankAt?one.bank:null,choices=one&&!banked.includes(one)?[one,...banked]:banked,rows=new Map();
  const q=stockQuery.trim().toLowerCase();
  for(const b of one?(oneBank?[one]:[]):banked)for(const item of b.bank){
   if(q&&!item.name.toLowerCase().includes(q))continue;
   const key=moneyKey(item);
   let entry=rows.get(key);
   if(!entry){entry={...item,count:0,owners:[],_key:key};rows.set(key,entry);}
   entry.count+=item.count;entry.owners.push({name:b.name,count:item.count,at:b.bankAt});
  }
  const list=[...rows.values()];
  let total=0,unpriced=0;
  for(let i=0;i<list.length;i++){
   const r=list[i],p=moneyPrice(r),w=p?p.value*r.count:null;
   r._worth=w;
   if(w==null)unpriced++;else total+=w;
  }
  const totals=list.length?'<div class="op-kpis"><div class="op-kpi"><b>'+gp(Math.round(total))+(unpriced?' + ?':'')+'</b><span>value of matching items</span><small>'+(unpriced?unpriced+' item kinds without a price':'7-day market average, else shop price')+'</small></div><div class="op-kpi"><b>'+nf(list.length)+'</b><span>item kinds</span></div></div>':'';
  const byName=(a,b)=>a.name.localeCompare(b.name)||a._key.localeCompare(b._key);
  list.sort(stockSort==='name'?byName:stockSort==='value'?(a,b)=>(a._worth==null)-(b._worth==null)||(b._worth??0)-(a._worth??0)||byName(a,b):(a,b)=>b.count-a.count||byName(a,b));
  const shown=list.slice(0,stockLimit),known=one?!!oneBank:banked.length>0,hasItems=one?!!oneBank?.length:banked.some(b=>b.bank.length);
  const empty=!known?'No bank snapshots have been reported.':!hasItems?'The reported banks are empty.':'No items match “'+E(stockQuery.trim())+'”. Try another item.';
  return page(title('Owned stock / bank observations','Supply ledger','Every bank, or one account\'s bank. Pack and bank stock stay separate.')+stockTabs()+'<select id="op-stock-account" class="op-search" aria-label="Bank to show"><option value="">All banks · '+banked.length+' accounts</option>'+choices.map(b=>'<option value="'+E(b.name)+'" '+(one?.name===b.name?'selected':'')+'>'+E(safeName(b.name))+(b.side&&b.side!=='local'?' · '+E(b.side):'')+'</option>').join('')+'</select>'+
   (one?(oneBank?'<p class="op-sub">'+E(safeName(one.name))+' · '+oneBank.length+' slots · observed '+age(one.bankAt)+' ago</p><div class="op-actions">'+button('Open bank window','bank-window',one.name)+'</div>':'<div class="op-notice">No bank snapshot has been reported for '+E(safeName(one.name))+'.</div>'):'')+'<div id="op-stock-summary">'+totals+'</div>'+
   `<input class="op-search" id="op-stock-search" aria-label="Find owned supply" placeholder="Find an item…" value="${E(stockQuery)}">`+'<label class="stock-sort op-sub">Sort by<select id="op-stock-sort" class="op-search" aria-label="Sort supplies">'+[['quantity','Quantity'],['value','Stack value'],['name','Item name']].map(([id,label])=>'<option value="'+id+'"'+(stockSort===id?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'+'<div id="op-stock-list"><p class="op-sub" role="status">Showing '+nf(shown.length)+' of '+nf(list.length)+' item kinds'+(list.length>shown.length?' · totals include all matches':'')+'</p>'+(list.length?shown.map(r=>'<div class="op-card" style="margin-bottom:7px"><div class="op-card-title"><strong>'+icon(r,20)+' '+E(r.name)+'</strong><strong>'+nf(r.count)+' <small class="op-sub">· '+(r._worth!=null?gp(Math.round(r._worth)):'unpriced')+'</small></strong></div>'+firstOwners(r.owners,o=>'<div class="op-dependency"><button data-op="bank-account" data-value="'+E(o.name)+'">'+E(safeName(o.name))+'</button><span>'+nf(o.count)+' <small class="'+(!o.at||Date.now()-o.at>3_600_000?'op-late':'op-sub')+'">· '+age(o.at)+' old</small></span></div>',r._key)+'</div>').join(''):'<div class="op-empty">'+empty+'</div>')+(list.length>shown.length?button('Show '+nf(Math.min(80,list.length-shown.length))+' more','stock-more'):'')+'</div>');
 }
 // The first four owners of an item stand open. The rest open on a click.
 function firstOwners(owners,row,key){const more=owners.slice(4);return owners.slice(0,4).map(row).join('')+(more.length?'<details data-detail-key="own-'+E(key)+'"><summary>'+nf(more.length)+' more accounts</summary>'+more.map(row).join('')+'</details>':'');}
 function refreshStock(){
  const fresh=document.createElement('div');fresh.innerHTML=stock();
  for(const id of ['#op-stock-summary','#op-stock-list']){const next=fresh.querySelector(id);if(next)$(id)?.replaceWith(next);}
 }
 // Fleet deck: what the whole team is doing, then one compact row per account.
 // Idle share of the last ticks (XP Tracker tick efficiency): the Most idle filter sorts by it, and a playing row shows it.
 const idleOf=b=>window.atlasXp?.efficiency(b.timeline)?.idle??null;
 const SKILL_ICONS=new Set(['attack','defence','strength','hitpoints','ranged','prayer','magic','cooking','woodcutting','fletching','fishing','firemaking','crafting','smithing','mining','herblore','agility','thieving','slayer','runecraft']);
 const skillIcon=b=>{const s=[b.goalSkill,b.rateSkill,b.role].map(x=>String(x||'').toLowerCase()).find(x=>SKILL_ICONS.has(x));return '/client-assets/skill-'+(s||'overall')+'.png';};
 const totalLevel=b=>Array.isArray(b.skills)?b.skills.filter(s=>s.name!=='Overall'&&!/^Stat\d+$/.test(s.name)).reduce((n,s)=>n+(s.level||0),0):0;
 const overallRank=b=>Array.isArray(b.ranks)?b.ranks.find(r=>r.board==='Overall'):null;
 const compactRate=n=>n>=999500?(n/1e6).toFixed(1)+'M':n>=1e3?Math.round(n/1e3)+'k':String(Math.round(n));
 // A rank line: the climb reads upward, so a lower rank draws higher.
 function rankSpark(hist){const v=(hist||[]).filter(Number.isFinite);if(v.length<2)return '';const lo=Math.min(...v),hi=Math.max(...v),w=88,h=22;const pts=v.map((n,k)=>(k/(v.length-1)*w).toFixed(1)+','+(hi===lo?h/2:2+(n-lo)/(hi-lo)*(h-4)).toFixed(1)).join(' ');return '<svg class="fl-spark" viewBox="0 0 '+w+' '+h+'" aria-hidden="true"><polyline points="'+pts+'"/></svg>';}
 function fleetDeck(){
  const team=bots().filter(b=>!b.reserved),live=team.filter(b=>b.operation==='observed'),inWorldOurs=team.filter(b=>b.inWorld),levels=team.reduce((n,b)=>n+totalLevel(b),0);
  const boards=(S?.boards||[]).filter(x=>x.best?.rank),overall=boards.find(x=>x.board==='Overall')?.best,top=[...boards].filter(x=>x.board!=='Overall').sort((a,b)=>a.best.rank-b.best.rank)[0];
  const tile=(action,value,label,main,note,extra='')=>'<button class="op-kpi fl-tile" data-op="'+action+'" data-value="'+E(value)+'"><small>'+E(label)+'</small><b>'+main+'</b><span>'+note+'</span>'+extra+'</button>';
  return '<div id="op-fleet-deck" class="op-kpis fl-deck">'+tile('fleet-filter','working','Playing now',nf(live.length)+'<i> / '+nf(team.length)+'</i>',E(nf(inWorldOurs.length)+' in world · '+nf(S?.world?.players||0)+' players'))+tile('fleet-filter','all','Fleet levels',nf(levels),E('average '+nf(Math.round(levels/Math.max(1,team.length)))))+(overall?tile('open','boards','Best overall','#'+nf(overall.rank),E(safeName(overall.name)),rankSpark(overall.hist)):'')+(top?tile('open','boards','Best board','#'+nf(top.best.rank),E(top.board+' · '+safeName(top.best.name))):'')+'</div>';
 }
 // Goal progress by XP, as the XP Tracker counts it: on this server's curve level 70 holds 13% of the XP to 99, so a
 // level ratio (71%) would overstate it. Without the XP or the curve, the level ratio stands.
 function goalShare(b){if(!(Number.isFinite(b.goalNow)&&b.goalLevel>0&&b.goalNow<b.goalLevel))return null;const need=globalThis.atlasXp?.xpForLevel?.(b.goalLevel);return Number.isFinite(b.goalXp)&&need>0?Math.min(100,Math.max(0,b.goalXp/need*100)):Math.min(100,b.goalNow/b.goalLevel*100);}
 function fleetRow(b){
  const trouble=fleetRow._issues?fleetRow._issues.has(b):issues().includes(b),live=b.operation==='observed',rank=overallRank(b),total=totalLevel(b),operator=window.atlasOperator?.()??true;
  const state=st(b)[1].replace(/^./,c=>c.toUpperCase());
  const w=b.inWorld&&b.pos&&b.pos.x>=2944&&b.pos.x<=3391?(b.pos.z>=3520&&b.pos.z<4000?Math.floor((b.pos.z-3520)/8)+1:b.pos.z>=9920&&b.pos.z<10400?Math.floor((b.pos.z-9920)/8)+1:0):0;
  const doing=trouble&&b.result?resultSummary(b.result):E(operator?window.atlasRace?.find(S,b.name)?.stage?.title||b.currentGoal||b.goal||(b.remote?b.side+' side':b.role||''):window.atlasJobName?.(b.currentGoal||b.goal||'')??'');
  const goal=goalShare(b);
  const idleVal=live?(fleetRow._idle?fleetRow._idle.get(b):idleOf(b)):null;
  return '<div class="fl-row '+(live?'on':trouble?'bad':'')+'" data-account-row="'+E(b.name)+'"><button class="fl-main" data-op="account" data-value="'+E(b.name)+'" title="'+E((operator&&!b.remote?'Control ':'View ')+safeName(b.name))+'"><span class="fl-icon"><img src="'+skillIcon(b)+'" alt=""><i></i></span><span class="fl-text"><span class="fl-line"><b>'+E(safeName(b.name))+'</b>'+(total?'<em>'+nf(total)+'</em>':'')+'</span><span class="fl-sub'+(trouble?' op-late':'')+'">'+E(state)+(w?' · wildy '+w:'')+(b.xpPerHour>0?' · '+compactRate(b.xpPerHour)+' xp/h':'')+(live&&idleVal!=null?' · '+Math.round(idleVal)+'% idle':'')+(doing?' · '+doing:'')+'</span>'+(rank?'<span class="fl-rank">#'+nf(rank.rank)+(rank.delta>0?' <u>▲'+nf(rank.delta)+'</u>':rank.delta<0?' <s>▼'+nf(-rank.delta)+'</s>':'')+'</span>':'')+(goal!=null?'<span class="op-meter fl-goal" title="'+E(b.goalSkill+' '+b.goalNow+' of '+b.goalLevel+' · '+Math.round(goal)+'% of the XP')+'"><i style="width:'+goal.toFixed(1)+'%"></i></span>':'')+'</span></button><div class="fl-acts">'+(operator?button('Bank','bank-account',b.name):'')+'</div></div>';
 }
 // The public row. The dot and the green edge say who plays, so the row has no state word. The watched account's row
 // opens with what a watcher asks next: where the account is, its goal and its last finished run.
 function publicRow(b){
  const live=b.operation==='observed',rank=overallRank(b),total=totalLevel(b),open=b.name===sel,state=st(b)[1].replace(/^./,c=>c.toUpperCase());
  const racing=window.atlasRace?.rowText(S,b.name)||'',job=racing||(window.atlasJobName?.(b.currentGoal||b.goal||'')??''),odd=!live&&!/^(Offline|Ended)$/.test(state)?state:'';
  const goal=goalShare(b);
  // The line ends in an ellipsis when it is wider than the panel ("farm Taverley Dungeon Chaos druids for herbs, ..."):
  // its title holds the whole text.
  const subText=[total&&!racing?'Total '+nf(total):'',odd,b.xpPerHour>0&&!racing?compactRate(b.xpPerHour)+' xp/h':'',job].filter(Boolean).join(' · '),sub=E(subText);
  const rankTip=rank?'Overall rank'+(rank.delta?(rank.delta>0?', up ':', down ')+nf(Math.abs(rank.delta))+(rank.since?' in '+age(rank.since):''):''):'';
  // Party (RuneLite's party plugin): a hitpoints bar on the icon of an account that plays with less than its full hitpoints.
  const health=typeof window.atlasCurrentHp==='function'?window.atlasCurrentHp(b):null,hurt=health&&health.now<health.max,hp=hurt?'<span class="fl-hp" title="Hitpoints '+E(health.now)+' / '+E(health.max)+'"><span style="width:'+Math.max(0,Math.min(100,health.now/health.max*100)).toFixed(0)+'%"></span></span>':'';
  let more='';
  if(open){
   const near=b.inWorld&&b.pos?String(window.atlasPlaceNear?.(b.pos.x,b.pos.z)||''):'',place=!near?'':/^(north|south|east|west) of /.test(near)?near:'near '+near,seen=b.lastSeen||b.at,last=racing?null:(S?.results||[]).filter(r=>r.name===b.name&&!r.practice).sort((x,y)=>y.at-x.at)[0];
   const facts=[b.combat!=null?'Combat '+b.combat:'',place,!b.inWorld&&seen?'seen '+age(seen)+' ago':''].filter(Boolean).map(E).join(' · ');
   const link=(op,id,label)=>'<button class="fl-link" data-op="'+op+'" data-value="'+E(b.name)+'" title="'+label+'" aria-label="'+label+'">'+(window.atlasRailIcon?.(id)||label)+'</button>';
   more='<div class="fl-more">'+(facts?'<span>'+facts+'</span>':'')+
    (goal!=null?'<span>'+E(b.goalSkill+' '+b.goalNow+' → '+b.goalLevel+(b.eta?' · '+b.eta:''))+'</span><span class="op-meter fl-goal"><i style="width:'+goal.toFixed(1)+'%"></i></span>':'')+
    (last?'<span class="'+(last.ok===false?'op-late':'')+'">'+(last.ok===false?'Stopped':live?'Before this':'Finished')+(last.text?': '+E(window.atlasOutcome?.(last)??last.text):'')+' · '+age(last.at)+' ago</span>':'')+
    '<span class="fl-links">'+(b.remote?'':link('account-xp','xp','XP Tracker'))+link('account-hs','boards','Hiscores')+'</span></div>';
  }
  return '<div class="fl-row '+(live?'on':'')+(open?' sel':'')+'" data-account-row="'+E(b.name)+'"><button class="fl-main" data-op="account" data-value="'+E(b.name)+'" aria-expanded="'+open+'" title="'+E('Watch '+safeName(b.name))+'"><span class="fl-icon"><img src="'+skillIcon(b)+'" alt="">'+hp+'<i title="'+E(state)+'"></i></span><span class="fl-text"><span class="fl-line"><b>'+E(safeName(b.name))+'</b>'+(rank?'<span class="fl-rank" title="'+E(rankTip)+'">#'+nf(rank.rank)+(rank.delta>0?' <u>▲'+nf(rank.delta)+'</u>':rank.delta<0?' <s>▼'+nf(-rank.delta)+'</s>':'')+'</span>':'')+'</span>'+(sub?'<span class="fl-sub"'+(racing&&subText===racing?' data-race-row="'+E(b.name)+'"':'')+' title="'+sub+'">'+sub+'</span>':'')+(goal!=null&&!open?'<span class="op-meter fl-goal" title="'+E(b.goalSkill+' '+b.goalNow+' of '+b.goalLevel+' · '+Math.round(goal)+'% of the XP')+'"><i style="width:'+goal.toFixed(1)+'%"></i></span>':'')+'</span></button>'+more+'</div>';
 }
 function fleet(){return fleetView();}
 // The first screen of a new checkout: no account has reported yet.
 const firstBot='<div class="op-first"><strong>No bots yet</strong><p>Run these two commands in the project folder. They play a new account on your own practice server, from level 1 to 45 Woodcutting. The first run also builds the server.</p><code>bun tools/worktree-setup.ts --bench</code><code>bun run bench skiller:woodcutting:fresh45</code><p>A practice run prints its ticks in the terminal. A bot that plays from this folder shows here.</p></div>';
 function fleetView(collect){if(!S)return page(title((window.atlasOperator?.()??true)?'Accounts / bot control':'Accounts','Account fleet','')+'<p class="op-sub" role="status">Waiting for fleet data…</p><div class="op-kpis fl-deck op-skel" aria-hidden="true">'+'<div class="op-kpi fl-tile"><i></i><i></i></div>'.repeat(4)+'</div><div id="op-fleet-list" class="op-skel" aria-hidden="true">'+'<div class="fl-row"><i></i><i></i></div>'.repeat(6)+'</div>');const fleetWild=p=>{if(!p||p.x<2944||p.x>3391)return 0;const s=p.z>=3520&&p.z<4000?3520:p.z>=9920&&p.z<10400?9920:0;return s?Math.floor((p.z-s)/8)+1:0;};const operator=window.atlasOperator?.()??true,all=bots(),issueList=issues(),issueSet=new Set(issueList),isPlaying=b=>b.operation==='observed',isRacing=b=>!!window.atlasRace?.find(S,b.name),isIssue=b=>!isPlaying(b)&&issueSet.has(b),isPaused=b=>!isPlaying(b)&&!isIssue(b)&&(b.operation==='paused'||b.reserved),isOffline=b=>!isPlaying(b)&&!isIssue(b)&&!isPaused(b);const idleByBot=new Map(),sideCounts=new Map();let playingCount=0,inWorldCount=0,wildyCount=0,idleCount=0,attentionCount=0,pausedCount=0,offlineCount=0;const q=fleetQuery.trim().toLowerCase().replaceAll('_',' '),visible=[];for(let i=0;i<all.length;i++){const b=all[i],playing=isPlaying(b),issue=!playing&&issueSet.has(b),paused=!playing&&!issue&&(b.operation==='paused'||b.reserved),offline=!playing&&!issue&&!paused,wildy=!!(b.inWorld&&fleetWild(b.pos)>0);let idleVal=null;if(playing){playingCount++;idleVal=idleOf(b);idleByBot.set(b,idleVal);if(idleVal!=null)idleCount++;}if(b.inWorld)inWorldCount++;if(wildy)wildyCount++;if(issue)attentionCount++;if(paused)pausedCount++;if(offline)offlineCount++;if(!b.practice){const sk=b.side||'local';sideCounts.set(sk,(sideCounts.get(sk)||0)+1);}if((!q||safeName(b.name).toLowerCase().replaceAll('_',' ').includes(q))&&(fleetFilter==='all'||fleetFilter==='working'&&playing||fleetFilter==='inworld'&&b.inWorld||fleetFilter==='wildy'&&wildy||fleetFilter==='attention'&&issue||fleetFilter==='paused'&&paused||fleetFilter==='held'&&offline||fleetFilter.startsWith('allocation:')&&allocation(b)===fleetFilter.slice(11)||fleetFilter.startsWith('side:')&&!b.practice&&(b.side||'local')===fleetFilter.slice(5)||fleetFilter==='idle'&&playing&&idleVal!=null))visible.push(b);}const sides=S?.fleetSides?.sides||[],orders=S?.fleetSides?.orders||[];const filters=[['all','All',all.length,'All tracked accounts'],['working','Playing',playingCount,'Accounts actively playing with a fresh worker'],['inworld','In world',inWorldCount,'Accounts present in the live world feed (may differ from Playing)'],['wildy','Wilderness',wildyCount,'Accounts currently in the Wilderness'],...(idleCount||fleetFilter==='idle'?[['idle','Most idle',idleCount,'Playing accounts sorted by idle percentage']]:[]),...(operator||attentionCount||fleetFilter==='attention'?[['attention',operator?'Attention':'Failed',attentionCount,'Blocked, failed, died, or stale accounts']]:[]),...(pausedCount||fleetFilter==='paused'?[['paused','Paused',pausedCount,'Paused or reserved accounts']]:[]),['held','Offline',offlineCount,'Offline or ended accounts']];const sorted=[...visible].sort(fleetFilter==='idle'?(a,b)=>(idleByBot.get(b)??-1)-(idleByBot.get(a)??-1)||a.name.localeCompare(b.name):(a,b)=>Number(isPlaying(b))-Number(isPlaying(a))||Number(isRacing(b))-Number(isRacing(a))||a.name.localeCompare(b.name));const ownerView=isOwner();
  let rows;
  if(ownerView){
   fleetRow._issues=issueSet;fleetRow._idle=idleByBot;
   try{rows=sorted.map(fleetRow);}finally{fleetRow._issues=null;fleetRow._idle=null;}
  }else rows=sorted.map(publicRow);
  const rowsHtml=collect?collect(sorted,rows):rows.join('');
  const tools=ownerView?'<details class="fl-tools" data-detail-key="fleet-summary"><summary>Fleet totals and sync status</summary>'+fleetDeck()
   +(sides.length&&operator?'<div id="op-fleet-sides" class="op-filter op-sides" title="Each fleet side: accounts and its last fleet-data sync. A side is late when its snapshot is older than 30 minutes.">'+sides.map(x=>'<button data-op="fleet-filter" data-value="side:'+E(x.side)+'" class="'+(fleetFilter==='side:'+x.side?'active':'')+(x.late&&!retiredSide(x)?' op-late':'')+'">'+E(x.side)+' · '+(sideCounts.get(x.side)||0)+' · '+(x.at?'synced '+age(x.at)+' ago':'never synced')+'</button>').join('')+'</div>':'<div id="op-fleet-sides" hidden></div>')+'</details>':'';
  return page(`<input class="op-search" id="op-fleet-search" aria-label="Search account fleet" placeholder="Find an account…" value="${E(fleetQuery)}">`+'<div class="op-filter" data-fleet-filter-bar>'+filters.map(([f,label,n,tip])=>'<button data-op="fleet-filter" data-value="'+f+'" title="'+E(tip)+'" class="'+(fleetFilter===f?'active':'')+'">'+label+'<span class="op-count">'+n+'</span></button>').join('')+'</div>'
   +tools+(orders.length&&operator?'<div id="op-fleet-orders" class="op-card"><strong>Cross-side orders · '+orders.length+'</strong>'+orders.map(o=>'<div class="op-dependency"><span>'+E(safeName(o.from))+' → '+E(safeName(o.to))+' · '+E(o.item)+' × '+nf(o.count)+'</span><span class="'+(o.late||o.state==='failed'||o.state==='reconcile'?'op-late':'')+'">'+(o.state==='failed'?'failed':o.state==='reconcile'?'needs reconciliation':o.state==='half'?'half done':'')+(o.state!=='failed'&&o.state!=='reconcile'&&o.end?(o.state==='half'?' · ':'')+(o.late?'late by '+age(o.end):'due in '+dur(o.end-Date.now())):'')+'</span></div>').join('')+'</div>':'<div id="op-fleet-orders" hidden></div>')
   +'<div id="op-fleet-list">'+(rowsHtml||(all.length?'<div class="op-empty">No accounts match this filter.</div>':operator?firstBot:'<div class="op-empty">No accounts to show.</div>'))+'</div>');}
 function account(){const b=bots().find(b=>b.name===sel);if(!b)return page(title('Account control','Choose an account','Select an account from the title bar or fleet plugin.')+button('Open fleet','open','fleet','primary'));const accountWild=p=>{if(!p||p.x<2944||p.x>3391)return 0;const s=p.z>=3520&&p.z<4000?3520:p.z>=9920&&p.z<10400?9920:0;return s?Math.floor((p.z-s)/8)+1:0;};const w=accountWild(b.pos),hold=meta?.accountHolds?.find(h=>h.name===b.name),jobsFor=tasks().filter(t=>t.account===b.name||t.participants?.includes(b.name)).sort((a,b)=>(b.status==='running'||b.status==='pending')-(a.status==='running'||a.status==='pending')||(b.finishedAt||b.startedAt||b.createdAt||0)-(a.finishedAt||a.startedAt||a.createdAt||0)||String(a.id).localeCompare(String(b.id))),coins=Array.isArray(b.bank)?b.bank.find(i=>(i.baseId??i.id)===995)?.count??0:null,hp=typeof window.atlasRecordedHp==='function'?window.atlasRecordedHp(b):null,currentHp=typeof window.atlasCurrentHp==='function'?window.atlasCurrentHp(b):null;return page(title((window.atlasOperator?.()??true)?'Account / '+(b.role||'unassigned'):'Account',safeName(b.name),b.at?((window.atlasOperator?.()??true)?'Snapshot '+age(b.at)+' old':'Updated '+age(b.at)+' ago'):'No account snapshot')+'<div class="op-card-title">'+badge(b.operation==='observed'?'running':issues().includes(b)?'failed':'pending',(window.atlasOperator?.()??true)?b.operation||'unknown':b.inWorld?'online':'offline')+(hold?badge('pending',hold.owner==='dashboard'?'Dashboard hold':'External hold'):'')+'</div><div class="op-actions">'+(window.atlasOperator?.()??true?button('Open bank','bank-account',b.name):'')+((window.atlasOperator?.()??true)&&!b.remote?button('Prepare next job','account-job',b.name,'primary'):'')+'</div><div class="op-kpis"><div class="op-kpi"><b>'+(hp?E(hp.now)+' / '+E(hp.max):'—')+'</b><span>'+(currentHp?'current hitpoints':'recorded hitpoints')+'</span><small>'+(hp?age(hp.at)+' old':'Not reported')+'</small></div><div class="op-kpi"><b>'+(b.combat??'—')+'</b><span>combat level</span></div><div class="op-kpi"><b>'+(()=>{const skills=b.skills?.filter(s=>s.name!=='Overall'&&!/^Stat\d+$/.test(s.name));return skills?.length?skills.reduce((n,s)=>n+s.level,0):'—';})()+'</b><span>'+((window.atlasOperator?.()??true)?'reported total level':'total level')+'</span></div>'+(()=>{const o=b.ranks?.find(r=>r.board==='Overall');return o?.time?'<div class="op-kpi" title="The Overall board ranks by total level, then by the playtime when the total was reached; that time stays fixed until the next level."><b>'+E(o.time)+'</b><span>board time at total '+nf(o.level)+'</span><small>Overall rank #'+nf(o.rank)+'</small></div>':'';})()+((window.atlasOperator?.()??true)?'<div class="op-kpi"><b>'+(coins==null?'—':gp(coins))+'</b><span>coins in saved bank</span><small>'+(b.bankAt?age(b.bankAt)+' old':'Not reported')+'</small></div>':'')+'</div><div class="op-card"><strong>'+((window.atlasOperator?.()??true)?'Assignment':'Doing now')+'</strong><p>'+E((window.atlasOperator?.()??true)?b.currentGoal||b.goal||'No assignment reported':window.atlasJobName?.(b.currentGoal||b.goal||'Nothing reported')??'')+'</p>'+(b.planJob?.next&&b.planJob.next!==(b.currentGoal||b.goal)?'<h4>Next step</h4><p>'+E(b.planJob.next)+'</p>':'')+(issues().includes(b)&&b.result?'<h4>Why it stopped</h4><p class="op-late" title="'+E(b.result)+'">'+resultSummary(b.result)+'</p>':'')+'</div><div class="op-actions">'+button('Inventory','game-tab','inventory')+button('Equipment','game-tab','equipment')+button('Skills','game-tab','skills')+button('Quests','game-tab','quests')+'</div><dl class="op-meta"><dt>Position</dt><dd>'+(b.pos?b.pos.x+', '+b.pos.z+' · floor '+b.pos.level+(w?' · Wilderness '+w:''):'Not reported')+'</dd><dt>'+((window.atlasOperator?.()??true)?'World feed':'Status')+'</dt><dd>'+((window.atlasOperator?.()??true)?(b.inWorld?'Present':'Not present'):b.inWorld?'In the world':'Offline')+'</dd>'+((window.atlasOperator?.()??true)?'<dt>Process</dt><dd>'+(b.remote?'Runs on the '+E(b.side)+' side':b.processActive?'Observed active':'Not observed active')+'</dd><dt>Bank snapshot</dt><dd>'+(b.bankAt?age(b.bankAt)+' old':'Not reported')+'</dd>':(b.side&&(window.atlasOperator?.()??true)?'<dt>Side</dt><dd>'+E(b.side)+'</dd>':''))+((window.atlasOperator?.()??true)?'<dt>Role</dt><dd>'+E(b.role||'No role')+'</dd>':'')+'</dl>'+(!(window.atlasOperator?.()??true)?'':'<div class="op-eyebrow">Account commands</div>'+(b.remote?'<div class="op-notice">This account belongs to the '+E(b.side)+' side. That machine runs it; cross-side work goes through fleet orders (Fleet sides plugin).</div>':b.reserved?'<div class="op-notice">Reserved account. Its route owner controls launches.</div>':hold?.owner==='other'?'<div class="op-notice">An existing owner holds this account. The dashboard will not clear that hold.</div>':'<div class="op-card"><p>Stop writes the worker\'s stop file. Release removes the dashboard hold; it does not start a worker.</p>'+(window.atlasOperator?.()??true?'<div class="op-actions">'+button(hold?'Release dashboard hold':'Request account stop',hold?'account-release':'account-pause',b.name,hold?'':'danger')+(b.planJob?.script?button(b.planJob.enabled?'Switch job off':'Switch job on',b.planJob.enabled?'job-disable':'job-enable',b.name):'')+'</div>':'<p class="op-sub">Sign in as owner to control this account.</p>')+'</div>')+'<div class="op-eyebrow">Linked chains</div>'+(jobsFor.slice(0,5).map(jobButton).join('')||'<p class="op-sub">No active chain currently names this account.</p>')));}
 function raw(){const b=bots().find(b=>b.name===sel),snapshot={observedAt:S?.now,account:b?{name:safeName(b.name),at:b.at,operation:b.operation,ironman:b.ironman??null,goal:b.currentGoal||b.goal,position:b.pos,hp:b.hp,hpAt:b.hpAt,result:b.result,bankAt:b.bankAt,questsAt:b.questsAt,inventory:b.inventory,equipment:b.equipment,equipmentObserved:b.equipmentObserved,skills:b.skills,assignment:b.planJob}:null,coordination:{fresh:S?.coordination?.fresh,paused:S?.coordination?.paused,counts:S?.coordination?.counts,agents:S?.coordination?.agents,tasks:b?tasks().filter(t=>t.account===b.name||t.participants?.includes(b.name)).slice(0,20):[]}};const json=JSON.stringify(snapshot,null,2);return page(title('Evidence / observed state','Raw evidence','Whitelisted account and queue fields. No credentials or model prompts.')+button('Copy evidence JSON','copy',json)+'<pre class="op-evidence">'+E(json)+'</pre>');}
 // Game results, newest first: the live ones or the practice ones. Equal results in a row fold into one line with a count.
 // A worker ends with one line: words, then `name=value` parts, or JSON. `outcome` says it in words: what ran, what it
 // gained, how long it took and why it stopped. The line itself stays one click away.
 const upper=s=>s.replace(/^./,c=>c.toUpperCase());
 const plain=text=>upper(String(text).replace(/\bxfer-[\d-]+\s*/g,'').replace(/([A-Za-z])[-_](?=[A-Za-z])/g,'$1 ').replace(/\((\d+)\)\s*x(\d+)/g,' ×$2').replace(/\s+/g,' ').trim());
 const shorten=(s,max)=>s.length>max?s.slice(0,max).replace(/[\s,;:]+\S*$/,'')+'…':s;
 const ENDED_EARLY='it ended before its goal was met';
 // Status files cut long results, so the JSON is often unfinished: read its "key":value pairs one by one.
 function jsonWords(text,ok){
  const o={};for(const m of text.matchAll(/"([A-Za-z_]\w*)":("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|null)/g))try{o[m[1]]=JSON.parse(m[2]);}catch{/* skip */}
  if(!ok)return ['error','reason','failure','detail','stop'].map(k=>o[k]).filter(v=>typeof v==='string'&&/\w/.test(v)).slice(0,2).map(v=>v.replace(/^Error:\s*/,'')).join(', ')||(o.targetMet===false?ENDED_EARLY:'');
  return Object.entries(o).filter(([k,v])=>k!=='ok'&&v).slice(0,4).map(([k,v])=>k.replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/_/g,' ').toLowerCase()+' '+(typeof v==='number'?nf(v):v)).join(', ');
 }
 // Why a run stopped: its first words, and the reason that its parts give.
 function reasonOf(t,head,json){
  const words=head.split(/; last log line/)[0].replace(/\bError:\s*/g,'').replace(/[:;\s]+$/,''),blocked=/^stalled: event loop blocked for (\d+) s/.exec(words),step=/^step (.+)$/.exec(words);
  if(/^stop file\b/.test(words))return 'A stop file ended it';
  if(blocked)return 'The PC was too busy: the worker stood still for '+blocked[1]+' s';
  const tail=t.slice(head.length).trim(),part=/(?:^|\s)(?:failure|error|reason)=(?!-)(.+?)(?=\s[A-Za-z]\w*=|\s*\{|\s*$)/.exec(tail)?.[1]||/^\S+=\S*:\s+(.+?)(?=\s[A-Za-z]\w*=|\s*$)/.exec(tail)?.[1],rule=/(?:^|\s)stop=(\S+)/.exec(tail)?.[1];
  const why=(json||part||'').replace(/^Error:\s*/,'')||(rule?'its stop rule "'+plain(rule).toLowerCase()+'" ended it':/(?:^|\s)targetMet=(?:false|0)\b/.test(tail)?ENDED_EARLY:'');
  return shorten(plain([step?'The step "'+step[1]+'" failed':words,why].filter(Boolean).join(': ')),140)||'It gave no reason';
 }
 function outcome(r){
  const raw=String(r?.text??''),ok=typeof r?.ok==='boolean'?r.ok:/^ok\b/.test(raw);
  // A visitor gets the name of the job in place of the line of the worker.
  if(!/^(ok|fail)\b/.test(raw))return{ok,what:plain(raw),why:'',gains:[],facts:[],rest:[]};
  // The server keeps 240 characters: a last number that the cut touches is not whole.
  const whole=raw.length<240,t=raw.replace(/^(ok|fail)\b[:\s]*/,'').replace(/\s*\(at \{.*$/,'').replace(/\{"x":(\d+),"z":(\d+)[^}]*\}?/g,'$1,$2')+(whole?' ':'');
  const num=k=>Number(new RegExp('(?:^|\\s)'+k+'=(\\d+)(?=\\s)').exec(t)?.[1]||0),gains=new Map(),add=(skill,xp)=>{if(xp>0)gains.set(upper(skill),xp);};
  const xp=/(?:^|\s)xp=(\S*)/.exec(t),list=(xp?.[1]||'').split(',').filter(Boolean);if(!whole&&xp&&xp.index+xp[0].length===t.length)list.pop();
  for(const part of list){const [skill,n]=part.split('=');add(skill,Number(n));}
  for(const m of t.matchAll(/(?:^|\s)([a-z]+)Xp=(\d+)(?=\s)/g))add(m[1],Number(m[2]));
  const json=t.search(/\{\s*"/),first=t.search(/(?:^|\s)[A-Za-z]\w*=/),head=t.slice(0,Math.min(...[json,first,t.length].filter(n=>n>=0))),told=json>=0?jsonWords(t.slice(json),ok):'';
  const words=ok?[plain(head.split(/;\s/)[0]),told].filter(Boolean).join(': '):reasonOf(t,head,told);
  // The long job of a race account says nothing about one stage. The server names the stage.
  const job=/Iron ?Man .*speedrun/i.test(r?.goal||'')?'':shorten(plain(String(r?.goal||'').replace(/^(?:(?:mission|campaign|goal):)+/,'').split(/[;(]|\s—\s|:\s/)[0].replace(/:/g,' ')),70);
  const what=r?.stage||(ok&&words)||job,qp=num('qp'),ticks=num('ticks'),at=/(?:^|\s)at=(\d+),(\d+)/.exec(t),low=num('hpMin'),again=num('retries');
  return{ok,what,why:ok?'':words,gains:[...gains].sort((a,b)=>b[1]-a[1]),
   facts:[/\bdied=true\b/.test(t)&&'died',qp&&count(qp,'quest point'),ticks&&count(ticks,'tick')].filter(Boolean),
   rest:[ok&&words&&words!==what&&words,at&&'Ended at '+at[1]+', '+at[2],low&&'Lowest health '+low,again&&count(again,'step was done again','steps were done again')].filter(Boolean)};
 }
 const gained=(gains,max)=>gains.slice(0,max).map(([skill,xp])=>'+'+nf(xp)+' '+skill).join(', ')+(gains.length>max?' and '+count(gains.length-max,'more skill'):'');
 // The same in one line of text, for the chat box and the fleet rows.
 // The chat box asks for each line again with each state, so a line is read once.
 const readLines=new Map();
 function outcomeLine(r){
  const key=[r?.ok,r?.stage,r?.goal,r?.text].join('|');
  if(!readLines.has(key)){const o=outcome(r);if(readLines.size>500)readLines.clear();readLines.set(key,[o.what,o.why,gained(o.gains,3),...o.facts].filter(Boolean).join(' · '));}
  return readLines.get(key);
 }
 window.atlasOutcome=outcomeLine;
 const resultSummary=text=>E(outcomeLine({text}));
 // One row per cause: repeats of one account's result, and the same result on several accounts within two minutes
 // (one job's cohort failing together), with the account's own name and the numbers masked.
 function activity(){
  // Activity tabs: run outcomes (Live, Practice), and the Loot and Supplies of each account (RuneLite's Loot Tracker and
  // the Supplies Used plugin, from the server's flow.ts: changes of pack and worn gear between status files).
  // A stop file is no fault.
  const okOf=r=>typeof r.ok==='boolean'?r.ok:/^ok\b/.test(String(r.text)),fault=r=>!okOf(r)&&!/^fail stop file\b/.test(String(r.text)),failed=(S?.results||[]).filter(r=>!r.practice&&fault(r)).length;
  const activityTabs=()=>'<div class="op-filter">'+[['live','Live'],...(failed||activityFilter==='failed'?[['failed','Failed '+failed]]:[]),['practice','Practice'],['loot','Loot'],['supplies','Supplies'],['shots','Shots']].map(([id,label])=>'<button class="'+((activityFilter||'live')===id?'active':'')+'" data-op="activity-filter" data-value="'+id+'">'+label+'</button>').join('')+'</div>';
  // Shots (the Screenshot gallery, client-shell.js): the newest pictures first, with what took them and when.
  function shotsView(){
   const {shots=[],cfg={}}=window.atlasShots?.()||{};
   const box=(k,label)=>'<label class="shot-cfg"><input type="checkbox" data-shot-cfg="'+k+'" '+(cfg[k]?'checked':'')+'> '+label+'</label>';
   const settings='<div class="op-filter shot-settings">'+box('level','Level-ups')+box('death','Deaths')+'<label class="shot-cfg">Loot over <select data-shot-cfg="loot">'+[0,10000,100000,1000000].map(v=>'<option value="'+v+'" '+(cfg.loot===v?'selected':'')+'>'+(v?gp(v)+' gp':'off')+'</option>').join('')+'</select></label></div>';
   return settings+(shots.length?'<div class="shot-grid">'+shots.map(s=>'<button class="shot" data-shot="'+E(s.id)+'" title="'+E(safeName(s.name)+' · '+s.text)+'">'+(s.url?'<img src="'+E(s.url)+'" alt="">':'')+'<span>'+E(safeName(s.name))+' · '+E(s.text)+'</span><small>'+age(s.at)+' ago</small></button>').join('')+'</div>':'<div class="op-empty">No screenshots yet. They are taken of the watched account in the 3D view.</div>');
  }
  function flowBoxes(kind){
  const price=i=>moneyPrice(i)?.value??null;
  const summarize=list=>{let total=0,missing=0;const priced=new Array(list.length);for(let i=0;i<list.length;i++){const it=list[i],p=price(it);if(p==null){missing++;priced[i]={it,p:null,val:0};}else{const val=p*it.count;total+=val;priced[i]={it,p,val};}}return {total,missing,priced};};
  const rows=bots().filter(b=>!b.practice&&b.flow&&(kind==='loot'?b.flow.loot:b.flow.used).length).map(b=>{const list=kind==='loot'?b.flow.loot:b.flow.used,sum=summarize(list);return {b,list,sum,hours:Math.max(1/60,((b.flow.at??Date.now())-b.flow.since)/3.6e6)};}).sort((x,y)=>y.sum.total-x.sum.total);
  if(!rows.length)return '<div class="op-empty">'+(kind==='loot'?'No account has gained an item since its session started.':'No account has used an item since its session started.')+'</div>';
  return rows.map(({b,list,sum,hours})=>{const v=sum.total,otherSum=summarize(kind==='loot'?b.flow.used:b.flow.loot),net=kind==='loot'?v-otherSum.total:otherSum.total-v,missing=sum.missing,netMissing=missing+otherSum.missing;
   return '<div class="op-card loot-box'+(kind==='supplies'?' loot-used':'')+'"><div class="op-card-title"><button data-op="account" data-value="'+E(b.name)+'">'+E(safeName(b.name))+'</button><strong>'+gp(Math.round(v))+' gp'+(missing?' + ?':'')+' <small class="op-sub">· '+gp(Math.round(v/hours))+'/h'+(missing?' + ?':'')+'</small></strong></div>'+
    '<div class="loot-grid">'+sum.priced.sort((x,y)=>y.val-x.val).slice(0,40).map(({it:i,p,val})=>'<span class="loot-item" title="'+E(i.name)+' × '+nf(i.count)+(p!=null?' · '+gp(Math.round(val))+' gp':' · unpriced')+'">'+icon(i,32)+(i.count>1?'<span class="qty'+(i.count>=1e7?' qty-m':i.count>=1e5?' qty-k':'')+'">'+(i.count>=1e7?Math.floor(i.count/1e6)+'M':i.count>=1e5?Math.floor(i.count/1e3)+'K':i.count)+'</span>':'')+'</span>').join('')+'</div>'+
    (list.length>40?'<p class="op-sub">'+(list.length-40)+' more item kinds, in the total.</p>':'')+'<p class="op-sub">Since '+age(b.flow.since)+' ago · net '+(net<0?'−':'')+gp(Math.abs(Math.round(net)))+' gp'+(netMissing?' (priced items only; '+netMissing+' unpriced item kinds)':'')+' (loot less supplies) · observed changes, not exact loot</p></div>';}).join('');
 }
if(activityFilter==='shots')return page(title('Events / screenshots','Activity journal','Pictures of the 3D view on level-ups, deaths and valuable loot of the watched account, kept in this browser.')+(window.atlasRecapHtml?.()??'')+activityTabs()+shotsView());if(activityFilter==='loot'||activityFilter==='supplies')return page(title('Events / '+(activityFilter==='loot'?'loot':'supplies used'),'Activity journal',activityFilter==='loot'?'What each account gained since its session started, by GE value.':'What each account used since its session started: food, runes, ammunition, sales.')+(window.atlasRecapHtml?.()??'')+activityTabs()+flowBoxes(activityFilter));const causeOf=r=>okOf(r)+'|'+String(r.text??'').split(String(r.name)).join('@').replace(/\d+/g,'#'),practice=activityFilter==='practice',rows=[];for(const r of (S?.results||[]).filter(r=>!!r.practice===practice&&(activityFilter!=='failed'||fault(r))&&((window.atlasOperator?.()??true)||!window.atlasHousekeeping?.(r.text))).map(r=>(window.atlasOperator?.()??true)?r:{...r,text:window.atlasJobName?.(r.text)??r.text}).sort((a,b)=>b.at-a.at)){const prev=rows[rows.length-1];if(prev&&prev.r.name===r.name&&prev.r.text===r.text){prev.n++;continue;}if(prev&&prev.r.name!==r.name&&!prev.names.includes(r.name)&&prev.at-r.at<120_000&&causeOf(prev.r)===causeOf(r)){prev.names.push(r.name);prev.at=r.at;continue;}rows.push({r,n:1,names:[r.name],at:r.at});if(rows.length>=40)break;}
  // The whole list counts, not the rows: a row can hold several runs.
  const all=(S?.results||[]).filter(r=>!!r.practice===practice),faults=all.filter(fault),bad=faults.length,owner=window.atlasOperator?.()??true;
  const lead=!all.length?'No run has ended':bad?count(bad,'run','runs')+' failed':all.length===1?'The run went well':'All '+nf(all.length)+' runs went well';
  return page(title('What ended last?',lead,bad?'Of the last '+nf(all.length)+' runs. The newest failure is '+span(Math.max(0,S.now-Math.max(...faults.map(r=>r.at))))+' old.'+(owner?' Open a run to see its raw line.':''):all.length&&owner?'Open a run to see its raw line.':'','op-lead')+(window.atlasRecapHtml?.()??'')+(owner?activityTabs():'')+rows.map(({r,n,names})=>{
   const o=outcome(r),who=names.length>1?names.length+' accounts · '+names.slice(0,2).map(safeName).join(', ')+(names.length>2?' +'+(names.length-2):''):safeName(r.name);
   return '<details class="op-result" data-detail-key="run-'+E(r.name+'-'+r.at)+'"><summary><div class="op-card-title"><strong>'+E(who)+'</strong>'+badge(o.ok?'running':'failed',o.ok?'Done':'Stopped')+'</div>'+(o.what?'<p>'+E(o.what)+'</p>':'')+(o.why?'<p class="op-late">'+E(o.why)+'</p>':'')+
    (o.gains.length?'<p class="op-gains">'+o.gains.slice(0,4).map(([skill,xp])=>'<span>'+(globalThis.skillIcon?.(skill)??'')+'+'+nf(xp)+' '+E(skill)+'</span>').join('')+(o.gains.length>4?'<span>and '+count(o.gains.length-4,'more skill')+'</span>':'')+'</p>':'')+
    '<small>'+[...o.facts,age(r.at)+' ago',n>1?n+' times in a row':''].filter(Boolean).join(' · ')+'</small></summary><div class="op-more-body">'+(o.gains.length>4?'<p>'+E(gained(o.gains,99))+'.</p>':'')+(o.rest.length?'<p>'+E(o.rest.join('. '))+'.</p>':'')+(names.length>1?'<p>'+E(names.map(safeName).join(', '))+'</p>':'')+(owner?'<code class="op-raw">'+E(r.text)+'</code>':'')+'<div class="op-actions">'+button('Open '+safeName(r.name),'account',r.name)+(owner?button('Copy the line','copy',r.text):'')+'</div></div></details>';
  }).join('')+(!rows.length?'<div class="op-empty">'+(practice?'No practice run is kept.':activityFilter==='failed'?'No run failed.':'The next run shows here when it ends.')+'</div>':''));}
 function recentCommands(){
  return (meta?.requests||[]).slice(0,8).map(r=>{
   const state=String(r.status||'unknown'),tone=['rejected','refused','failed','not-applied'].includes(state)?'failed':state==='submitted'||state==='pending'||state.endsWith('-requested')?'pending':state==='accepted'||/(?:-released|-cleared|-recorded|-enabled|-disabled)$/.test(state)?'good':'',note=String(r.note||'');
   return '<div class="op-card"><div class="op-card-title"><strong>'+E(r.action)+'</strong>'+badge(tone,state)+'</div><p>'+E(r.taskId||r.id)+' · '+age(r.at)+' ago</p>'+(note?'<p class="op-sub">'+E(note.slice(0,240))+(note.length>240?'…':'')+'</p>':'')+(r.taskId?button('Open job','task',r.taskId):'')+'</div>';
  }).join('');
 }
 function dispatch(){return page(title('Fleet Brain / operator desk','Operator commands','Send a validated Brain override, clear a quarantined defect, or inspect catalog activities.')+
  (!meta?'<div class="op-notice error">'+E(metaError||'Loading command session…')+'</div>':'')+
  `<form class="op-form" id="op-dispatch"><label>Command<select name="kind">${[['override-account','Override account activity'],['clear-defect','Clear quarantined defect']].map(([v,n])=>`<option value="${v}" ${draft.kind===v?'selected':''}>${n}</option>`).join('')}</select></label>`+
  (draft.kind==='override-account'?`<label>Ordinary account<select name="account" required><option value="">Choose an account</option>${bots().filter(b=>!b.reserved&&!b.remote).map(b=>`<option ${draft.account===b.name?'selected':''}>${E(b.name)}</option>`).join('')}</select></label>`:'')+
  `<label>Catalog activity<select name="activityId" ${draft.kind==='clear-defect'?'required':''}><option value="">${draft.kind==='clear-defect'?'Choose an activity':'Use planner selection (optional)'}</option>${caps().map(c=>`<option value="${E(c.id)}" ${draft.activityId===c.id?'selected':''}>${E(c.id)}</option>`).join('')}</select></label>`+
  (draft.kind==='override-account'?`<label>Duration · minutes<input name="durationMin" type="number" min="1" max="1440" value="${draft.durationMin||30}" required></label>`:'')+
  `<label>Reason<textarea name="reason" placeholder="Why apply this operator command?">${E(draft.reason||'')}</textarea></label><button class="op-button primary wide" type="submit" ${submitting||!meta?'disabled':''}>${submitting?'Submitting…':'Send to Fleet Brain'}</button></form>`+
  (message?'<div id="op-dispatch-status" role="status" class="op-notice">'+E(message)+'</div>':'')+'<div class="op-eyebrow">Recent operator commands</div>'+recentCommands()+library());}
 const defaultHidden=['raw'];
 const pluginNames={race:'Race',operations:'Command centre',xp:'XP Tracker',gear:'Gear Advisor',boards:'Hiscores',world:'World',ge:'Grand Exchange',prs:'Pull requests',jobs:'Agents & jobs',dispatch:'Jobs desk',stock:'Supply ledger',fleet:'Fleet',goals:'Project goals',account:'Account overview',activity:'Activity',machine:'Host resources',manager:'Configuration',raw:'Raw evidence',info:'Info'};
 function manager(){const hidden=hiddenPlugins(),shown=Object.entries(pluginNames).filter(([id,name])=>!['operations','manager'].includes(id)&&!hiddenHere(id)&&name.toLowerCase().includes(pluginQuery.trim().toLowerCase()));return page(title('Configuration','Plugins','Switch a plugin off to take it off the toolbar. Every plugin stays reachable through command search.')+'<input id="op-plugin-search" class="rl-search" placeholder="Find a plugin…" aria-label="Search plugins" value="'+E(pluginQuery)+'"><div class="rl-plugins" id="op-plugin-list">'+shown.sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=>`<label class="rl-plugin" title="Show on the toolbar" data-plugin-row="${E(name.toLowerCase())}">${window.atlasRailIcon?.(id)||'<span class="rl-plugin-dot"></span>'}<span class="rl-plugin-name">${E(name)}</span><input type="checkbox" class="rl-switch" data-pin="${id}" ${hidden.includes(id)?'':'checked'}></label>`).join('')+(!shown.length?'<p class="op-empty" role="status">No plugins match your search.</p>':'')+'</div><h4 class="op-eyebrow" style="margin-top:10px">Notifications</h4><label class="rl-plugin">'+(window.atlasRailIcon?.('alerts')||'')+'<span class="rl-plugin-name">Desktop notifications</span><input type="checkbox" class="rl-switch" data-notify '+(window.atlasNotify?.on()?'checked':'')+'></label><p class="op-sub" data-notify-status role="status">'+E(window.atlasNotify?.status?.()||'Notifications off.')+'</p><button class="game-control" data-notify-test '+(window.atlasNotify?.on()?'':'disabled')+'>Test notification</button><button class="game-control" id="op-notify-cancel" data-notify-cancel '+(window.atlasNotify?.pending?.()?'':'hidden')+'>Cancel permission request</button><label class="op-sub">Sidebar width<select id="op-width" class="op-wide-setting">'+(![288,340,420].includes(saved('width',340))?'<option value="'+saved('width',340)+'" selected>Custom · '+saved('width',340)+' px</option>':'')+'<option value="288" '+(saved('width',340)===288?'selected':'')+'>Compact · 288 px</option><option value="340" '+(saved('width',340)===340?'selected':'')+'>Comfortable · 340 px</option><option value="420" '+(saved('width',340)===420?'selected':'')+'>Wide · 420 px</option></select></label><div class="op-actions">'+button('Reset workspace','reset-workspace')+'</div>');}
 function hiddenPlugins(){const value=saved('hidden',defaultHidden);return Array.isArray(value)?value.filter(id=>typeof id==='string'):defaultHidden;}
 window.atlasPluginNames={...pluginNames,board:'Board detail'};window.atlasCommand=(action,extra)=>command(action,extra?.task,extra?.definition,extra?.account,extra?.text);
 // The link keeps `track=1` while the race track is open, so a copied link opens it on another device.
 let trackLinked=/(?:^|&)track=1(?:&|$)/.test(globalThis.location?.hash?.slice(1)||'');
 function openTrack(){window.atlasTrack=!!window.atlasRace.open(()=>S,()=>sel,()=>Date.now()+(S?.clockOffset||0),{closed:()=>{window.atlasTrack=false;render();body.querySelector('[data-op="race-track"]')?.focus({preventScroll:true});}});if(window.atlasTrack)render();}
 let openBoardsOnly=false;
 const race=()=>'<div class="rc-page">'+window.atlasRace.html(S,sel,openBoardsOnly)+'</div>';
 const views={race,operations,goals,machine,fleet,account,raw,activity,jobs,dispatch,stock,manager};window.atlasPlugins={};for(const [id,render]of Object.entries(views))window.atlasPlugins[id]={label:pluginNames[id],render:target=>{target._h=null;target.innerHTML=render();moveRace();}};
 function reconcileFleet(container){
  const list=container?.querySelector?.('#op-fleet-list'),search=container?.querySelector?.('#op-fleet-search');
  if(!list||!search)return false;
  // Compare rendered strings before parsing. The outer page contains only the controls and empty-list fallback.
  const rows=[];
  const html=fleetView((sorted,markup)=>{
   for(let i=0;i<sorted.length;i++)rows.push({key:sorted[i].name,html:markup[i]});
   return '';
  });
  if(list._fleetHtml===html&&list._rows?.length===rows.length&&rows.every((r,i)=>r.html===list._rows[i].html))return true;
  const fresh=document.createElement('div');fresh.innerHTML=html;
  const nextList=fresh.querySelector('#op-fleet-list');
  if(!nextList)return false;
  list._fleetHtml=html;list._rows=rows;
  const deck=container.querySelector('#op-fleet-deck'),nextDeck=fresh.querySelector('#op-fleet-deck');
  if(deck&&nextDeck){
   const curTiles=new Map([...deck.querySelectorAll('[data-op][data-value]')].map(b=>[b.dataset.op+'|'+b.dataset.value,b]));
   const nextTiles=[...nextDeck.querySelectorAll('[data-op][data-value]')];
   if(curTiles.size===nextTiles.length&&nextTiles.every(n=>curTiles.has(n.dataset.op+'|'+n.dataset.value))){
    for(const nt of nextTiles){const ct=curTiles.get(nt.dataset.op+'|'+nt.dataset.value);if(ct.className!==nt.className)ct.className=nt.className;if(ct._h!==nt.innerHTML){ct._h=nt.innerHTML;ct.innerHTML=nt.innerHTML;}}
   }else{deck.innerHTML=nextDeck.innerHTML;}
  }else if(!deck&&nextDeck){search.before(nextDeck);}
  const bar=container.querySelector('[data-fleet-filter-bar]'),nextBar=fresh.querySelector('[data-fleet-filter-bar]');
  if(bar&&nextBar){
   const curBtns=new Map([...bar.querySelectorAll('[data-op="fleet-filter"]')].map(b=>[b.dataset.value,b])),keepBtns=[];
   for(const nb of nextBar.querySelectorAll('[data-op="fleet-filter"]')){
    let cb=curBtns.get(nb.dataset.value);
    if(!cb){cb=nb;}else{
     if(cb.className!==nb.className)cb.className=nb.className;
     if(cb.title!==nb.title)cb.title=nb.title;
     if(cb._h!==nb.innerHTML){cb._h=nb.innerHTML;cb.innerHTML=nb.innerHTML;}
    }
    keepBtns.push(cb);
   }
   const btnSet=new Set(keepBtns);for(const c of [...bar.children])if(!btnSet.has(c))c.remove();
   let curB=bar.firstElementChild;for(const b of keepBtns){if(curB===b)curB=curB.nextElementSibling;else bar.insertBefore(b,curB||null);}
  }
  for(const sid of ['#op-fleet-sides','#op-fleet-orders']){
   const curEl=container.querySelector(sid),nextEl=fresh.querySelector(sid);
   if(curEl&&nextEl){curEl.hidden=nextEl.hidden;curEl.className=nextEl.className;curEl.title=nextEl.title;if(curEl._h!==nextEl.innerHTML){curEl._h=nextEl.innerHTML;curEl.innerHTML=nextEl.innerHTML;}}
  }
  const active=document.activeElement,focusKey=list.contains(active)?active.closest?.('[data-account-row]')?.dataset?.accountRow:null,focusOp=focusKey?active.dataset?.op:null;
  const prevRows=new Map([...list.querySelectorAll('.fl-row[data-account-row]')].map(r=>[r.dataset.accountRow,r]));
  if(!rows.length){
   const emptyHtml=nextList.innerHTML;if(list._h!==emptyHtml||list.children.length){list._h=emptyHtml;list.innerHTML=emptyHtml;}
   return true;
  }
  list._h=null;
  const changes=rows.filter(r=>prevRows.get(r.key)?._source!==r.html);
  if(changes.length)nextList.innerHTML=changes.map(r=>r.html).join('');
  const changed=new Map([...nextList.querySelectorAll('.fl-row[data-account-row]')].map(r=>[r.dataset.accountRow,r]));
  const keepRows=[];
  for(const row of rows){
   const er=prevRows.get(row.key);
   if(er?._source===row.html){keepRows.push(er);continue;}
   const nr=changed.get(row.key);
   if(!nr)return false;
   if(!er){nr._source=row.html;keepRows.push(nr);continue;}
   er._source=row.html;
   if(er.className!==nr.className)er.className=nr.className;
   const eb=er.querySelector(':scope > .fl-main'),nb=nr.querySelector(':scope > .fl-main');
   if(eb&&nb){
    if(eb.title!==nb.title)eb.title=nb.title;
    if(eb.getAttribute('aria-expanded')!==nb.getAttribute('aria-expanded')){
     if(nb.hasAttribute('aria-expanded'))eb.setAttribute('aria-expanded',nb.getAttribute('aria-expanded'));
     else eb.removeAttribute('aria-expanded');
    }
    if(eb._h!==nb.innerHTML){eb._h=nb.innerHTML;eb.innerHTML=nb.innerHTML;}
   }else if(er._h!==nr.innerHTML){er._h=nr.innerHTML;er.innerHTML=nr.innerHTML;}
   for(const [selCls,nxtNode] of [[':scope > .fl-acts',nr.querySelector(':scope > .fl-acts')],[':scope > .fl-more',nr.querySelector(':scope > .fl-more')]]){
    const curNode=er.querySelector(selCls);
    if(curNode&&nxtNode){if(curNode._h!==nxtNode.innerHTML){curNode._h=nxtNode.innerHTML;curNode.innerHTML=nxtNode.innerHTML;}}
    else if(!curNode&&nxtNode){er.append(nxtNode);}
    else if(curNode&&!nxtNode){curNode.remove();}
   }
   keepRows.push(er);
  }
  const rowSet=new Set(keepRows);
  for(const ch of [...list.children])if(!rowSet.has(ch))ch.remove();
  let curR=list.firstElementChild;
  for(const r of keepRows){if(curR===r)curR=curR.nextElementSibling;else list.insertBefore(r,curR||null);}
  if(focusKey&&!list.contains(document.activeElement)){
   const targetRow=list.querySelector('.fl-row[data-account-row="'+CSS.escape(focusKey)+'"]');
   (focusOp&&focusOp!=='account'?targetRow?.querySelector('[data-op="'+focusOp+'"]'):targetRow?.querySelector('.fl-main'))?.focus({preventScroll:true});
  }
  return true;
 }
 function renderCurrent(force=false){drawCurrent(force);if(typeof moveRace==='function')moveRace();}
 function drawCurrent(force){
  const id=api.selectedPlugin(),active=document.activeElement;if(!force&&body.contains(active)&&/INPUT|SELECT|TEXTAREA/.test(active.tagName)){if(id==='stock'&&stockView==='stock'&&active.id==='op-stock-search')refreshStock();if(id==='stock'&&stockView==='bill'&&(active.id==='op-bill-search'||active.id==='op-bill-batches'))refreshBill();if(id==='fleet'&&active.id==='op-fleet-search'&&typeof reconcileFleet==='function')reconcileFleet(body);return;}
  if(id==='fleet'&&!force&&typeof reconcileFleet==='function'&&body.querySelector?.('#op-fleet-list')&&reconcileFleet(body))return;
  if(views[id]){const nextHtml=views[id]();if(!force&&body._h===nextHtml)return;const scroll=body.scrollTop,focus=body.contains(active)?{id:active.id,op:active.dataset.op,value:active.dataset.value,detail:active.tagName==='SUMMARY'?active.parentElement.dataset.detailKey:null}:null,opened=[...body.querySelectorAll('details')].map((el,i)=>el.open?(el.dataset.detailKey||String(i)):null).filter(Boolean);
   body._h=nextHtml;body.innerHTML=nextHtml;body.querySelectorAll('details').forEach((el,i)=>{el.open=opened.includes(el.dataset.detailKey||String(i));});
   if(focus){const target=[...body.querySelectorAll('button,summary,[id]')].find(el=>focus.id?el.id===focus.id:focus.op?el.dataset.op===focus.op&&el.dataset.value===focus.value:focus.detail?el.tagName==='SUMMARY'&&el.parentElement.dataset.detailKey===focus.detail:false);(target||(focus.op==='stock-more'&&id==='stock'&&stockView==='stock'?body.querySelector('#op-stock-search'):null))?.focus({preventScroll:true});}body.scrollTop=scroll;
  }
 }
 function toast(text){$('.op-toast')?.remove();const el=document.createElement('div');el.className='op-toast';el.textContent=text;app.append(el);setTimeout(()=>el.remove(),6500);}
 async function loadMeta(){try{const r=await fetch('/api/control');if(!r.ok)throw Error('Command API unavailable ('+r.status+')');meta=await r.json();metaError='';}catch(e){metaError=e.message;}renderCurrent();}
 let commandBusy=false,commandEnd=0;
 async function command(action,payload,definition,account,text){
  if(!meta)await loadMeta();if(!meta)throw Error('Command service is unavailable. Your draft is saved.');
  if(meta.readOnly)throw Error('This dashboard is read-only; commands are disabled. Your draft is saved.');
  // A queued task travels whole under `task`; every other action's fields sit at the envelope's top level, where the
  // console reads them (an override's account and activity). The payload's own id names the command.
  const {id:_payloadId,...fields}=payload&&typeof payload==='object'?payload:{};
  const id=payload?.id?.replace(/^operator-/,'')||crypto.randomUUID(),extra=payload&&typeof payload==='object'&&action!=='queue'&&!definition?fields:{...(payload?{task:payload}:{}),...(definition?{definition}:{})},envelope=JSON.stringify({id,action,...extra,...(account?{account}:{}),...(text?{text}:{})});
  for(let attempt=0;attempt<2;attempt++){
   const previousNonce=meta.nonce,response=await fetch('/api/control',{method:'POST',headers:{'content-type':'application/json','x-atlas-control':previousNonce},body:envelope});
   let result;try{result=await response.json();}catch{throw Error('Command service returned HTTP '+response.status+'. Your draft is saved.');}
   if(response.status===403&&attempt===0){await loadMeta();if(meta?.nonce!==previousNonce)continue;}
   if(!response.ok)throw Error(result.error||'Command refused');
   message=result.taskId?'Submitted '+result.taskId+'.':result.status==='submitted'?'Submitted '+id+'.':result.status.replaceAll('-',' ')+'.';toast(message);await loadMeta();return result;
  }
 }
 function draftFromForm(){const f=$('#op-dispatch');if(!f)return;for(const [k,v]of new FormData(f))draft[k]=v;save('draft',draft);}
 body.addEventListener('input',e=>{if(e.target.id==='op-plugin-search'){pluginQuery=e.target.value;const fresh=document.createElement('div');fresh.innerHTML=manager();$('#op-plugin-list').replaceWith(fresh.querySelector('#op-plugin-list'));}if(e.target.closest('#op-dispatch'))draftFromForm();if(e.target.id==='op-fleet-search'){fleetQuery=e.target.value;if(!reconcileFleet(body)){const fresh=document.createElement('div');fresh.innerHTML=fleet();$('#op-fleet-list').replaceWith(fresh.querySelector('#op-fleet-list'));}}if(e.target.id==='op-library-search'){libraryQuery=e.target.value;const fresh=document.createElement('div');fresh.innerHTML=library();$('#op-library-list').replaceWith(fresh.querySelector('#op-library-list'));}if(e.target.id==='op-log-search'){logQuery=e.target.value;const fresh=document.createElement('div');fresh.innerHTML=collectionLog();const items=fresh.querySelector('#op-log-items');if(items)$('#op-log-items')?.replaceWith(items);}if(e.target.id==='op-stock-search'){stockQuery=e.target.value;stockLimit=80;refreshStock();}if(e.target.id==='op-bill-search'){billQuery=e.target.value;refreshBill();}if(e.target.id==='op-bill-batches'){billBatches=Math.max(1,Math.min(100,Math.floor(Number(e.target.value)||1)));refreshBill();}});
 body.addEventListener('change',e=>{if(e.target.closest('#op-dispatch')){draftFromForm();if(['kind','activityId'].includes(e.target.name)){const name=e.target.name,focused=document.activeElement===e.target;body.innerHTML=dispatch();if(focused)body.querySelector('#op-dispatch [name="'+name+'"]')?.focus({preventScroll:true});}}if(e.target.dataset.pin){const hidden=hiddenPlugins(),id=e.target.dataset.pin;save('hidden',e.target.checked?hidden.filter(x=>x!==id):[...new Set([...hidden,id])]);applyPins();}if(e.target.id==='op-width')setWidth(Number(e.target.value));if(e.target.id==='op-stock-account'){stockAccount=e.target.value;stockLimit=80;renderCurrent(true);}if(e.target.id==='op-stock-sort'){stockSort=e.target.value;stockLimit=80;refreshStock();}});
 body.addEventListener('submit',async e=>{if(e.target.id!=='op-dispatch')return;e.preventDefault();if(submitting)return;draftFromForm();submitting=true;const submitButton=e.target.querySelector('[type=submit]');submitButton.disabled=true;submitButton.textContent='Submitting…';message='';const signature=JSON.stringify(draft),id=pendingQueue?.signature===signature?pendingQueue.id:crypto.randomUUID();pendingQueue={id,signature};save('pending-queue',pendingQueue);try{const payload=draft.kind==='clear-defect'?{id,activityId:draft.activityId,reason:draft.reason}:{id,account:draft.account,activityId:draft.activityId||null,durationMin:Number(draft.durationMin||30),reason:draft.reason};await command(draft.kind,payload);pendingQueue=null;save('pending-queue',null);}catch(error){message=error.message;toast(message);}finally{submitting=false;const form=$('#op-dispatch');if(api.selectedPlugin()==='dispatch'&&form){const submit=form.querySelector('[type=submit]');if(submit){submit.disabled=!meta;submit.textContent='Send to Fleet Brain';}if(!body.contains(document.activeElement))renderCurrent(true);else{const notice=document.createElement('div');notice.id='op-dispatch-status';notice.className='op-notice';notice.setAttribute('role','status');notice.textContent=message;body.querySelector('#op-dispatch-status')?.remove();body.append(notice);}}}});
 app.addEventListener('click',async e=>{const board=e.target.closest('[data-board]'),journalJob=e.target.closest('[data-job]'),journalAccount=e.target.closest('[data-journal-account]'),dockLink=e.target.closest('[data-dock]'),allocationLink=e.target.closest('[data-allocation]');if(board){api.openPlugin('board');return;}if(journalJob){taskId=journalJob.dataset.job;api.openPlugin('jobs');return;}if(journalAccount){api.openPlugin('account');return;}if(dockLink&&dockLink.dataset.dock!=='events'){api.openPlugin(dockLink.dataset.dock);return;}if(allocationLink){fleetQuery='';fleetFilter=['held','reserved','demand'].includes(allocationLink.dataset.allocation)?'held':'all';api.openPlugin('fleet');return;}const el=e.target.closest('[data-op]');if(!el)return;const action=el.dataset.op,v=el.dataset.value;try{
  if(action==='race-filter'){openBoardsOnly=!openBoardsOnly;renderCurrent(true);return;}
  if(action==='evidence'){const part=body.querySelector('[data-detail-key="ops-'+v+'"]');if(part){part.open=true;part.scrollIntoView({block:'start'});}return;}
  if(action==='stock-more'){stockLimit+=80;renderCurrent(true);return;}if(action==='library-more'){libraryLimit+=40;renderCurrent(true);return;}if(action==='bank-account')stockLimit=80;
  if(action==='task-followup'){const task=tasks().find(t=>t.id===v);if(task)prepareDraft({task});}else if(action==='back')travel(-1);else if(action==='forward')travel(1);else if(action==='row-details')showRowDetails(el.closest('.data-row'));else if(action==='fleet-allocation'){fleetQuery='';fleetFilter='allocation:'+v;api.openPlugin('fleet');}else if(action==='activity-filter'){activityFilter=v;renderCurrent(true);}else if(action==='fleet-filter'){fleetFilter=v;if(!(api.selectedPlugin()==='fleet'&&reconcileFleet(body)))renderCurrent(true);}else if(action==='open')api.openPlugin(v);else if(action==='game-tab')api.gameTab(v);else if(action==='account-job'){prepareDraft({account:v,kind:'override-account'});}else if(action==='account-pause'||action==='account-release'||action==='clear-dead'||action==='clear-defect'||action==='job-disable'||action==='job-enable'||action==='swarm-pause'||action==='swarm-resume'){
   // After a command the same place holds the opposite button: the second click of a double click must not send it.
   if(commandBusy||Date.now()-commandEnd<700)return;commandBusy=true;el.disabled=true;
   try{await(action.startsWith('swarm-')?command(action):action==='clear-defect'?command('clear-defect',{activityId:v,reason:'Cleared from dashboard'}):command(action,null,null,v));}finally{commandBusy=false;commandEnd=Date.now();}
  }else if(action==='task'){taskId=v;api.openPlugin('jobs');}else if(action==='task-back'){taskId=null;api.openPlugin('jobs');}else if(action==='job-filter'){taskFilter=v;taskFilterPicked=true;taskId=null;renderCurrent(true);}else if(action==='dispatch')api.openPlugin('dispatch');else if(action==='draft-cap'){prepareDraft({capability:v});}else if(action==='bank-account'){pick(v);stockAccount=v;stockQuery='';stockView='stock';api.openPlugin('stock');}else if(action==='bank-window'){pick(v);api.openBank(el);}else if(action==='stock-view'){stockView=v;renderCurrent(true);}else if(action==='log-retry'){itemListError='';renderCurrent(true);}else if(action==='log-cat'){logCat=v;logQuery='';renderCurrent(true);}else if(action==='jobs-open'){taskFilter=v;taskFilterPicked=true;taskId=null;api.openPlugin('jobs');}else if(action==='fleet-open'){fleetFilter=v;fleetQuery='';api.openPlugin('fleet');}else if(action==='race-run'){pick(v);renderCurrent(true);}else if(action==='race-track')openTrack();else if(action==='account'){pick(v);if(isOwner())api.openPlugin('account');else if(api.selectedPlugin()!=='fleet'){fleetQuery='';fleetFilter='all';api.openPlugin('fleet');body.querySelector('.fl-row.sel')?.scrollIntoView({block:'nearest'});}}else if(action==='account-xp'){pick(v);api.openPlugin('xp');}else if(action==='account-hs'){window.atlasLookup?.(v);}else if(action==='copy'){await navigator.clipboard.writeText(v);toast('Copied '+(v.length>60?v.slice(0,60)+'…':v));}else if(['pause','resume'].includes(action)){el.disabled=true;await command(action);}else if(action==='palette')openPalette();else if(action==='game-settings')api.gameTab('settings');else if(action==='reset-workspace'){save('hidden',defaultHidden);setWidth(340);applyPins();renderCurrent(true);}
 }catch(error){message=error.message;toast(message);}finally{if(el.isConnected)el.disabled=false;}});
 const glyphs={operations:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',library:'M4 3h5v18H4zM11 3h4v18h-4zM17 4l4-1 4 17-4 1z',dispatch:'M12 3v18M3 12h18',alerts:'M12 3L1 21h22zM12 9v5m0 3v1',manager:'M3 6h18M3 12h18M3 18h18M7 3v6m10 0v6M9 15v6'};
 const OPERATOR_ONLY=['operations','dispatch','raw','jobs','machine','stock','goals','prs'];
 // A spectator's toolbar also leaves out the plugins that client-shell.js folds into Fleet.
 const hiddenHere=id=>!isOwner()&&(OPERATOR_ONLY.includes(id)||(window.atlasPublicHidden||[]).includes(id));
 window.atlasCommandPlugins=()=>Object.entries(pluginNames).filter(([id])=>!hiddenHere(id));
 window.atlasRecoveryRows=recoveryRows;
 const spectator=!(window.atlasOperator?.()??true);
 // Configuration is the wrench at the foot of the rail (client-shell.js), as in RuneLite.
 for(const id of ['operations','dispatch']){if(spectator&&OPERATOR_ONLY.includes(id))continue;const b=document.createElement('button');b.dataset.clientPlugin=id;b.setAttribute('aria-label',pluginNames[id]);b.innerHTML=window.atlasRailIcon?.(id)||'<svg viewBox="0 0 24 24"><path d="'+glyphs[id]+'"/></svg>';rail.insertBefore(b,id==='operations'&&rail.querySelector('[data-client-plugin="goals"]')||rail.querySelector('.rail-gap'));}
 for(const [id,name]of Object.entries(pluginNames)){if(rail.querySelector('[data-client-plugin="'+id+'"]')||id==='manager'||hiddenHere(id))continue;const b=document.createElement('button');b.dataset.clientPlugin=id;b.setAttribute('aria-label',name);b.innerHTML='<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM8 8h8M8 12h8M8 16h5"/></svg>';rail.insertBefore(b,rail.querySelector('.rail-gap'));}
 const commandButton=document.createElement('button');commandButton.className='op-command-button';commandButton.setAttribute('aria-label','Search commands');commandButton.dataset.tip='Find anything · Ctrl+K';commandButton.textContent='⌕';rail.prepend(commandButton);commandButton.onclick=()=>openPalette();
  function applyPins(){const hidden=hiddenPlugins(),operator=window.atlasOperator?.()??true;rail.querySelectorAll('[data-client-plugin]').forEach(b=>b.hidden=hidden.includes(b.dataset.clientPlugin)||hiddenHere(b.dataset.clientPlugin)||!!window.atlasPluginIdle?.(b.dataset.clientPlugin)&&api.selectedPlugin()!==b.dataset.clientPlugin);}
 function setWidth(width){width=Math.max(288,Math.min(520,width));app.style.setProperty('--workspace-width',width+'px');save('width',width);const select=$('#op-width');if(select){select.querySelectorAll('[data-custom]').forEach(e=>e.remove());if(![288,340,420].includes(width)){const option=new Option('Custom · '+width+' px',String(width));option.dataset.custom='1';select.add(option);}select.value=String(width);}}
 const resize=document.createElement('div');resize.className='plugin-resize';resize.setAttribute('aria-label','Resize plugin sidebar');panel.append(resize);resize.onpointerdown=e=>{resize.setPointerCapture(e.pointerId);const start=e.clientX,width=panel.getBoundingClientRect().width;resize.onpointermove=m=>setWidth(width+start-m.clientX);resize.onpointerup=resize.onpointercancel=resize.onlostpointercapture=()=>{resize.onpointermove=null;};};
 const status=document.createElement('div');status.className='op-statusbar';panel.append(status);
 function statusBar(){const write=html=>{if(status._h!==html){status._h=html;status.innerHTML=html;}};const lag=S?Date.now()+(S.clockOffset||0)-S.now:0,fresh=S&&!S.stateError&&lag>-5000&&lag<10000&&(typeof connected==='undefined'||connected);status.classList.toggle('stale',!fresh);write('<span><i class="live-dot"></i>'+(S&&fresh&&!S.stateError&&!(globalThis.atlasOperator?.()??true)?'':!S?'Connecting':S.stateError?'State error':!fresh?((globalThis.atlasOperator?.()??true)?'No new data':'Data is out of date'):S.hostedAge?((globalThis.atlasOperator?.()??true)?(globalThis.atlasLiveRoster?.()?'Live roster · published detail':'Published snapshot'):globalThis.atlasLiveRoster?.()?'Live':'Latest data'):'Live')+'</span><span>'+E(S?((globalThis.atlasOperator?.()??true)?ago(Math.max(0,lag+S.now-observedAt()))+' old':'Updated '+age(observedAt())+' ago'):'')+'</span>');}
 // The hosted page moves S.now to the viewer clock while its file is current and keeps the file's age in S.hostedAge.
 // A stale file keeps S.now at the file's own time, so the publish time (hosted.at) is the observation time: S.now
 // minus S.hostedAge would count the file's age twice.
 function observedAt(){const h=S.hosted?.at;return Number.isFinite(h)&&h>0?Math.min(h,S.now):S.now-(S.hostedAge||0);}
 // The overlay of the game, the panel and the list of accounts show one clock. New markup holds the numbers of the last
 // read, and the clock has run on since then: it moves on in the same frame, so no old number flashes.
 function moveRace(){if(!window.atlasRace?.race(S))return;const now=Date.now()+(S.clockOffset||0);for(const root of [body,document.querySelector('.game-overlay')])window.atlasRace.tick(root,S,sel,now);}
 // With no panel in the link the page opens on the race: the run in play, or our best finished run. A server that has just started sends the race a moment later.
 let raceFirst=0;
 // A visitor on a phone starts on the world.
 function openRaceFirst(){const race=window.atlasRace?.race(S);if(trackLinked&&race){trackLinked=false;openTrack();}if(!raceFirst||!S)return;if(!race&&Date.now()<raceFirst)return;raceFirst=0;if((race?.runs.length||race?.finished.length)&&(isOwner()||!matchMedia('(max-width:740px)').matches)&&api.selectedPlugin()==='fleet')api.openPlugin('race');}
 // The icon of the Command centre carries the number of needs.
 function needsBadge(){
  const icon=rail.querySelector('[data-client-plugin="operations"]'),n=needList()?.length||0;if(!icon||(icon.dataset.needs||'0')===String(n))return;
  if(n)icon.dataset.needs=n;else delete icon.dataset.needs;icon.setAttribute('aria-label',pluginNames.operations+(n?'. '+S.needs.title.replace(':','.'):''));
 }
 const oldRender=render;render=function(){oldRender();openRaceFirst();const rows=$('#rows');if(rows)rows.tabIndex=0;statusBar();applyPins();needsBadge();renderCurrent();enhanceRows();refreshContext();};
 function openPalette(initial=''){
  const previous=document.activeElement;$('.op-palette-overlay')?.remove();const overlay=document.createElement('div');overlay.className='op-palette-overlay';overlay.innerHTML='<div class="op-palette" role="dialog" aria-modal="true" aria-label="Command search"><div class="op-palette-top"><input aria-label="Search everything" placeholder="'+(isOwner()?'Find a plugin, account, job or script…':'Find a plugin or an account…')+'"><button aria-label="Close command search">Esc</button></div><div class="op-palette-results"></div><div class="op-palette-foot">↑ ↓ navigate · Enter open · Esc close · Ctrl+K search</div></div>';app.append(overlay);
  const input=overlay.querySelector('input'),results=overlay.querySelector('.op-palette-results');input.value=initial;
  const close=restore=>{overlay.remove();if(restore)(previous?.isConnected?previous:commandButton)?.focus({preventScroll:true});};
  const populate=()=>{const query=input.value.trim().toLowerCase(),operator=window.atlasOperator?.()??true,items=[...window.atlasCommandPlugins().map(([id,name])=>({kind:'Plugin',name,run:()=>api.openPlugin(id)})),...bots().map(b=>({kind:'Account',name:safeName(b.name),run:()=>{pick(b.name);if(!isOwner()){fleetQuery='';fleetFilter='all';}api.openPlugin('account');body.querySelector('.fl-row.sel')?.scrollIntoView({block:'nearest'});}})),...caps().map(c=>({kind:'Script',name:c.id+' · '+c.goal,run:()=>{prepareDraft({capability:c.id});}})),...tasks().map(t=>({kind:'Job',name:t.id+' · '+t.status,run:()=>{taskId=t.id;api.openPlugin('jobs');}}))].filter(i=>(i.name+' '+i.kind).toLowerCase().includes(query)).slice(0,40);results.innerHTML=items.map((i,n)=>'<button data-search-result="'+n+'"><span>'+E(i.name)+'</span><small>'+i.kind+'</small></button>').join('')||'<div class="op-empty">No matching commands, accounts or scripts.</div>';results.onclick=e=>{const b=e.target.closest('[data-search-result]');if(b){close(false);items[Number(b.dataset.searchResult)].run();}};};
  input.oninput=populate;overlay.querySelector('[aria-label="Close command search"]').onclick=()=>close(true);overlay.onclick=e=>{if(e.target===overlay)close(true);};
  overlay.onkeydown=e=>{
   e.stopPropagation();
   if(e.key==='Escape'){e.preventDefault();close(true);}
   if(e.key==='Tab'){const controls=[...overlay.querySelectorAll('input,button:not(:disabled)')],first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const buttons=[...results.querySelectorAll('button')],at=buttons.indexOf(document.activeElement);if(buttons.length)buttons[at<0?(e.key==='ArrowDown'?0:buttons.length-1):(at+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
   if(e.key==='Enter'&&document.activeElement===input){e.preventDefault();results.querySelector('button')?.click();}
  };populate();input.focus();
 }
 window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){if(document.querySelector?.('dialog[open]')||e.target?.closest?.('.op-palette-overlay,.op-detail-overlay,.game-bank'))return;e.preventDefault();openPalette();}},true);

 const pluginMemory=new Map(),past=[],future=[];let travelling=false;
 const travelBar=document.createElement('span');travelBar.className='op-travel';travelBar.innerHTML='<button data-op="back" aria-label="Previous plugin" title="Previous plugin · Alt+Left">‹</button><button data-op="forward" aria-label="Next plugin" title="Next plugin · Alt+Right">›</button>';panel.querySelector('.client-plugin-title').prepend(travelBar);
 const context=document.createElement('div');context.className='op-account-context';panel.querySelector('.client-plugin-title').after(context);
 // The bar of the picked account shows on the panels that are about one account.
 const NO_ACCOUNT=new Set(['race','operations','manager','machine','prs','goals','boards','stock','dispatch','info']);
 function refreshContext(){context.hidden=!isOwner()||NO_ACCOUNT.has(api.selectedPlugin());const b=bots().find(b=>b.name===sel),html=!S?'<div class="op-skel" aria-hidden="true"><i></i><i></i></div>':b?'<div><button data-op="account" data-value="'+E(b.name)+'"><strong>'+E(safeName(b.name))+'</strong></button><span>'+E(st(b)[1])+' · '+(b.liveAt&&b.inWorld?'live feed':age(b.at)+' old')+'</span></div><nav>'+((window.atlasOperator?.()??true)?button('Bank','bank-account',b.name):'')+((window.atlasOperator?.()??true)?button('Next job','account-job',b.name):'')+'</nav>':button('Choose an account','open','fleet')+'<span>Account context follows you between plugins</span>';if(context._h!==html){context._h=html;context.innerHTML=html;}travelBar.querySelector('[data-op=back]').disabled=!past.length;travelBar.querySelector('[data-op=forward]').disabled=!future.length;}
 window.atlasBeforePluginChange=(from,to)=>{if(from!==to)draftFromForm();pluginMemory.set(from,{scroll:body.scrollTop,page:typeof detailPage==='number'?detailPage:0,inner:$('#inspector')?.scrollTop||0,details:[...body.querySelectorAll('details')].map((el,i)=>el.open?(el.dataset.detailKey||String(i)):null).filter(Boolean)});if(from!==to&&!travelling){past.push(from);if(past.length>40)past.shift();future.length=0;}};
 window.atlasAfterPluginChange=(from,to)=>{const m=pluginMemory.get(to);if(m&&from!==to){if(!views[to]){detailPage=m.page;render();const inspector=$('#inspector');if(inspector)inspector.scrollTop=m.inner;}body.scrollTop=m.scroll;body.querySelectorAll('details').forEach((el,i)=>{el.open=(m.details||[]).includes(el.dataset.detailKey||String(i));});}else if(from!==to)body.scrollTop=0;enhanceRows();refreshContext();};
 function travel(direction){const source=direction<0?past:future,target=direction<0?future:past;if(!source.length)return;target.push(api.selectedPlugin());const id=source.pop();travelling=true;try{api.openPlugin(id);}finally{travelling=false;refreshContext();}}
 function prepareDraft({capability,account,kind,task}={}){
  draftFromForm();const act=task?.capability||capability||'';
  draft={...draft,activityId:act,account:account||task?.account||sel||'',durationMin:30,reason:task?.status==='failed'?(task.detail||task.why||''):''};
  draft.kind=kind||(task?.status==='failed'?'clear-defect':'override-account');
  save('draft',draft);api.openPlugin('dispatch');
 }
 function enhanceRows(){for(const row of body.querySelectorAll('.data-row')){
  if(row.dataset.interactive)continue;row.dataset.interactive='1';const label=row.querySelector('.label'),name=bots().find(b=>safeName(b.name)===label?.textContent.trim());
  if(name){const a=document.createElement('button');a.className='op-row-account';a.dataset.op='account';a.dataset.value=name.name;a.textContent=label.textContent;label.replaceChildren(a);}
  row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label','Inspect '+(label?.textContent||'evidence row'));row.addEventListener('click',e=>{if(!e.target.closest('button,a,input,select'))showRowDetails(row);});row.addEventListener('keydown',e=>{if(e.target===row&&['Enter',' '].includes(e.key)){e.preventDefault();showRowDetails(row);}});
 }}
 function showRowDetails(row){
  if(!row)return;$('.op-detail-overlay')?.remove();
  const key=row.dataset.rowKey,peers=key==null?[]:[...body.querySelectorAll('[data-row-key]')].filter(el=>el.dataset.rowKey===key),occurrence=peers.indexOf(row);
  const label=row.querySelector('.label')?.textContent||'Evidence',value=row.querySelector('.value')?.textContent||row.textContent,source=row.title||'No additional source was supplied for this row.',overlay=document.createElement('div');
  const close=()=>{overlay.remove();const target=row.isConnected?row:key==null||occurrence<0?null:[...body.querySelectorAll('[data-row-key]')].filter(el=>el.dataset.rowKey===key)[occurrence];(target||commandButton)?.focus({preventScroll:true});};
  overlay.className='op-detail-overlay';overlay.innerHTML='<section role="dialog" aria-modal="true" aria-label="Evidence details"><header><strong>'+E(label)+'</strong><button aria-label="Close evidence details">×</button></header><h4>Observed value</h4><p>'+E(value)+'</p><h4>Source and conditions</h4><pre>'+E(source)+'</pre>'+button('Copy evidence','copy',label+'\n'+value+'\n'+source)+'</section>';
  overlay.querySelector('[aria-label="Close evidence details"]').onclick=close;overlay.onclick=e=>{if(e.target===overlay)close();};
  overlay.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();close();}if(e.key==='Tab'){const controls=[...overlay.querySelectorAll('button:not(:disabled),a,input,select,textarea')],first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};
  app.append(overlay);overlay.querySelector('button').focus();
 }
 window.addEventListener('keydown',e=>{if(e.target?.closest?.('.op-palette-overlay,.op-detail-overlay,.game-bank')||document.querySelector?.('dialog[open]'))return;if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)&&!/^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName||'')&&!e.target?.isContentEditable){e.preventDefault();travel(e.key==='ArrowLeft'?-1:1);}},true);
 setWidth(saved('width',340));applyPins();statusBar();needsBadge();const linkedPlugin=api.restoreLinkedPlugin();if(!linkedPlugin)api.openPlugin('fleet');raceFirst=linkedPlugin?0:Date.now()+10000;if(S)openRaceFirst();setInterval(()=>{if(!document.hidden)moveRace();},200);if(!linkedPlugin&&!(window.atlasOperator?.()??true)&&matchMedia('(max-width:740px)').matches){const shell=document.querySelector('.app');shell?.classList.add('client-collapsed');shell?.classList.remove('mobile-plugin');$('#client-sidebar')?.setAttribute('aria-expanded','false');window.atlasSyncSidebar?.();}past.length=0;future.length=0;refreshContext();if(isOwner())loadMeta();setInterval(()=>{if(!document.hidden&&isOwner())loadMeta();},10000);setInterval(()=>{if(!document.hidden)statusBar();},2000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){statusBar();if(isOwner())loadMeta();}});window.atlasShellStarted?.();
})();
