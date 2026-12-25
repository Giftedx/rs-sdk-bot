import { expect, test } from 'bun:test';

test('release-paused is a rollout hold, not healthy work or a gameplay block',()=>{
 for(const state of ['paused: worker release','ended: release-paused after 1 runs','paused: Error: no worker progress: release pin missing; live starts paused'])
  expect(operationState({at:1000,result:'ok previous run',planJob:{state}},1001)).toBe('paused');
});
import { productionReview, worldSight } from './collection';

test('a silent player feed is no logout: the fresh status of a playing account keeps it in the world',()=>{
 const now=1_000_000,own={name:'HaggisNew',at:now-2_000,fresh:true,result:'',combat:126,pos:{x:2892,z:4812,level:0}};
 const seen={name:'Haggisnew',x:2890,z:4812,level:0,combat:126,seen:now-3_000};
 expect(worldSight(seen,now-3_000,own,now)).toBe(seen);
 // A start of the dashboard (no roster yet), and a gap of the feed after the last sight of the account.
 for(const [live,rosterAt] of [[undefined,0],[{...seen,seen:now-40_000},now-40_000]] as const)
  expect(worldSight(live,rosterAt,own,now)).toEqual({name:'HaggisNew',x:2892,z:4812,level:0,combat:126,seen:own.at});
 // The feed speaks and does not hold the account: it has left, however fresh its file is.
 expect(worldSight(undefined,now-3_000,own,now)).toBeNull();
 // With a silent feed, an old file, an ended session and a file with no place prove nothing.
 for(const other of [{...own,fresh:false},{...own,result:'ok logged out'},{...own,pos:undefined}])expect(worldSight(undefined,0,other,now)).toBeNull();
});

test('completed cow trips expose observed travel and spare pack capacity without claiming an optimum',()=>{
    const b={result:'ok mode=cow creditedKills=5 targetLevel=null',tick:381,ledger:{move:230},inventory:[{id:333},{id:333}]};
    expect(productionReview(b)).toEqual(['Last batch: 60% of ticks moving; review bank and route','Last cow batch used about 17/28 pack slots; review batch size']);
    expect(productionReview({...b,result:'ok mode=cow creditedKills=9 targetLevel=null',ledger:{move:140},inventory:[]})).toEqual([]);
    expect(productionReview({...b,result:'ok mode=cow creditedKills=2 targetLevel=10',ledger:{move:10}})).toEqual([]);
    expect(productionReview({...b,practice:true})).toEqual([]);
    expect(productionReview({...b,result:'fail no cow progress'})).toEqual([]);
    expect(productionReview({...b,result:'',tick:200})).toEqual([]);
    expect(productionReview({...b,result:'ok mode=draynor-oak banked=25',ledger:{}})).toEqual([]);
    expect(productionReview({...b,result:'ok mode=fire-access phase=reclaim'})).toEqual([]);
});
import { collectionState, operationState, isLoopback, effectiveJob, productionGoal, boundedOperation, capacityState, swarmSummaryView } from './collection';
test('normal failure counters do not mark productive workers blocked',()=>{
 expect(operationState({at:1000,phase:'t=2000 banked=25000 fails=40 picks=563',result:''},1001)).toBe('observed');
 expect(operationState({at:1000,phase:'Error: cannot reach bank',result:''},1001)).toBe('blocked');
 expect(operationState({at:1000,result:'fail stop-file'},1001)).toBe('paused');
 expect(operationState({at:1000,planJob:{state:'ended: blocked after 1 runs'},result:'ok endpoint inspected'},1001)).toBe('blocked');
});
test('bank evidence excludes packs, cargo, strangers and practice; flags name-only and old banks', () => {
    const c = collectionState([
        { name: 'a', bankAt: 1, bank: [{ name: 'Flax', count: 5 }, { name: 'Flax (noted)', count: 3 }], inventory: [{ name: 'Ore', count: 200 }] },
        { name: 'stranger', bankAt: 1, bank: [{ name: 'Sword', count: 1 }] },
        { name: 'b', practice: true, bank: [{ name: 'Food', count: 1 }] },
    ], ['a', 'b'], [{ name: 'a', at: 1, items: [{ name: 'Flax', count: 100 }] }],
    [{ from: 'a', to: 'b' }, { from: 'stranger', to: 'b' }], 400_000);
    expect(c.distinct).toBe(1);
    expect(c.items[0]?.count).toBe(8);
    expect(c.missingIds).toBe(2);
    expect(c.banks[0]?.state).toBe('stale');
    expect(c.pending[0]?.stale).toBe(true);
    expect(c.transferCount).toBe(1);
});
test('stale presence and fresh errors do not count as running', () => {
    // One session of an Iron Man run plays many steps, and the status keeps the result of the last one.
    const run = { at: 29_000, inWorld: true, result: 'ok qp=1 ticks=1632 died=false', planJob: { state: 'running' } };
    expect(operationState(run, 30_000)).toBe('observed');
    expect(operationState({ ...run, result: 'fail tbwt refused' }, 30_000)).toBe('observed');
    expect(operationState({ ...run, result: 'fail died=true' }, 30_000)).toBe('died');
    expect(operationState({ ...run, inWorld: false }, 30_000)).toBe('ended');
    expect(operationState({ ...run, planJob: { state: 'ended: ok' } }, 30_000)).toBe('ended');
    expect(operationState({ at: 1, inWorld: true }, 30_000)).toBe('unobserved');
    expect(operationState({ at: 29_000, result: 'error connection refused' }, 30_000)).toBe('failed');
    expect(operationState({ at: 29_000, phase: 'blocked path' }, 30_000)).toBe('blocked');
    expect(isLoopback('192.168.0.2')).toBe(false);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
});

test('mixed snapshot generations and noted IDs count one type', () => {
    const c = collectionState([{name:'a',bank:[{id:1780,baseId:1779,name:'Flax',count:4}]},
        {name:'b',bank:[{name:'Flax (noted)',count:7}]}],['a','b'],[],[],1);
    expect(c.distinct).toBe(1);
    expect(c.items[0]?.count).toBe(11);
    expect(c.missingIds).toBe(1);
    expect(c.banks.every(b=>b.state==='unknown')).toBe(true);
});
test('recent offline failures need attention; deliberate stops pause and ancient errors expire', () => {
    const now = 4_000_000;
    expect(operationState({at:now-120_000,result:'fail Error: bank'},now)).toBe('failed');
    expect(operationState({at:now-120_000,result:'fail no food',hp:{now:0}},now)).toBe('died');
    expect(operationState({at:now-120_000,result:'fail stop file'},now)).toBe('paused');
    expect(operationState({at:now-3_600_001,result:'fail Error: bank'},now)).toBe('offline');
});
test('fresh manual production supersedes disabled historical job and old results', () => {
    const status={name:'worker',at:29_000,goal:'Process 60 surplus fish',result:'',role:'cooking',lastRes:{at:1,text:'fail EFAULT'}};
    const job=effectiveJob(status,{enabled:false,goal:'old fishcook',state:'disabled'},true);
    expect(job.state).toBe('manual');expect(job.goal).toBe(status.goal);
    expect(productionGoal(job.goal)).toBe(true);
    expect(operationState(status,30_000)).toBe('observed');
    expect(operationState({...status,processActive:true},60_000)).toBe('active-stale');
    expect(operationState({...status,processActive:false},60_000)).toBe('offline');
    expect(effectiveJob({...status,result:'ok done'},{state:'disabled'},true).state).toBe('disabled');
});
test('known producer script identifies a custom manual goal without changing legacy mining jobs', () => {
    const goal='Live proof of ore fallback and completed mining actions';
    expect(productionGoal(goal,'scripts/gather-ore.ts')).toBe(true);
    expect(productionGoal('Live proof of tree fallback','scripts/gather-yews.ts')).toBe(true);
    expect(productionGoal('Reach Mining 99','scripts/mining-board.ts')).toBe(false);
    expect(productionGoal('Reach Mining 99')).toBe(false);
});
test('bounded operation distinguishes safe partial stops, fulfilled buffers and unreported legacy results', () => {
    const partial=boundedOperation({result:'ok boughtTotal=12 bankedTotal=12 spentTotal=56 coinReserve=5000 noBuyTicks=25 noBuyLimit=25 targetMet=0 stop=stock-wait'});
    expect(partial.targetMet).toBe(false);expect(partial.label).toContain('Partial stock');
    expect(partial.counters.spentTotal).toBe(56);expect(partial.counters.noBuyTicks).toBe(25);expect(partial.counters.noBuyLimit).toBe(25);
    expect(boundedOperation({result:'ok boughtTotal=0 bankedTotal=0 targetMet=1 stop=stock-target'}).label).toBe('Buffer ready · no new purchases');
    expect(boundedOperation({result:'ok boughtTotal=204 stop=stock-target'}).targetMet).toBeNull();
    expect(boundedOperation({phase:'bank t=30 boughtTotal=12 bankedTotal=12'}).counters.bankedTotal).toBe(12);
    expect(boundedOperation({result:'ok boughtTotal=7',phase:'old spentTotal=999'}).counters.spentTotal).toBeUndefined();
});

test('bounded operation reads late result counters without mixing phases or changing item units', () => {
    const result = ('ok boughtTotal=12 detail=' + 'x'.repeat(400) + ' bankedTotal=12 spentTotal=56 targetMet=0 noBuyTicks=25 noBuyLimit=25').slice(0, 293);
    const proof = boundedOperation({ result, counters: { boughtTotal: 12, bankedTotal: 12, spentTotal: 56, noBuyTicks: 25, noBuyLimit: 25, targetMet: 0, banked: 999, unknown: 99 } });
    expect(proof.counters).toEqual({ boughtTotal: 12, bankedTotal: 12, spentTotal: 56, noBuyTicks: 25, noBuyLimit: 25 });
    expect(proof.targetMet).toBe(false);
    expect(proof.label).toBe('Partial stock · target unmet');
    expect(boundedOperation({ result: 'ok boughtTotal=0', counters: { boughtTotal: 0, targetMet: 1 } }).label).toBe('Buffer ready · no new purchases');
    const ongoing = boundedOperation({ result: '', phase: 'bank boughtTotal=2 bankedTotal=2', counters: { boughtTotal: 999, bankedTotal: 999, targetMet: 1 } });
    expect(ongoing.counters).toEqual({ boughtTotal: 2, bankedTotal: 2 });
    expect(ongoing.targetMet).toBeNull();
    expect(boundedOperation({ result: 'ok mode=headless', counters: { made: 390, banked: 390, planned: 390, xpGain: 9750 } }).counters)
        .toEqual({ made: 390, banked: 390, planned: 390, xpGain: 9750 });
});

test('bounded operation accepts only finite nonnegative structured counters and explicit numeric fulfillment', () => {
    const proof = boundedOperation({ result: 'ok boughtTotal=7', counters: { boughtTotal: -1, bankedTotal: NaN, spentTotal: Infinity, maxItems: '20', noBuyTicks: null } });
    expect(proof.counters).toEqual({ boughtTotal: 7 });
    for (const targetMet of [2, -1, NaN, Infinity, '1', true, null])
        expect(boundedOperation({ result: 'ok', counters: { targetMet } }).targetMet).toBeNull();
    expect(boundedOperation({ result: 'ok targetMet=true', counters: { targetMet: 2 } }).targetMet).toBe(true);
    expect(boundedOperation({ result: 'ok spentTotal=' + '9'.repeat(400) }).counters).toEqual({});
});

test('actual bounded headless result reports390 output and explicit boolean fulfillment', () => {
    const result='ok mode=headless ok=true ticks=76 made=390 banked=390 planned=390 actions=26 bankTrips=2 xpGain=9750 shaftBank=330 featherBank=110 headlessBank=390 heldHeadless=0 reserveMet=true preserved=true targetMet=true stop=max-make hpMin=11 died=false failure=-';
    const proof=boundedOperation({result});
    expect(proof.targetMet).toBe(true);expect(proof.visible).toBe(true);expect(proof.label).toBe('Stock target met');
    expect(proof.counters).toEqual({made:390,banked:390,planned:390,xpGain:9750});
    for(const [token,value] of [['true',true],['false',false],['1',true],['0',false]] as const)
        expect(boundedOperation({result:`ok mode=steel made=15 banked=15 planned=30 targetMet=${token}`}).targetMet).toBe(value);
    for(const token of ['yes','2','trueish','10','']) expect(boundedOperation({result:`ok mode=headless made=390 banked=390 planned=390 targetMet=${token}`}).targetMet).toBeNull();
    expect(boundedOperation({result:'ok mode=headless made=390 banked=390 planned=390'}).targetMet).toBeNull();
    expect(boundedOperation({result:'ok banked=50000'}).counters.banked).toBeUndefined(); // Could be coins, not fletching output.
});

test('finished result plus a briefly retained world-feed avatar is offline, not an unobserved failure', () => {
    expect(operationState({at:1,result:'ok stop=stock-target targetMet=1',inWorld:true},30_000)).toBe('offline');
    expect(operationState({at:1,result:'',inWorld:true},30_000)).toBe('unobserved');
});

test('capacity uses fresh controller occupancy and queues only admission/mission waits', () => {
    const sw={at:1000,running:2,externalRunning:1,maxBots:6,minFreeGB:8,pendingReserveGB:1,jobs:[
        {account:'queued',enabled:true,state:'waiting: maxBots'}, {account:'QUEUED',enabled:true,state:'waiting: projected 7 GB free'},
        {account:'next',enabled:true,state:'running; updated mission queued'}, {account:'resume',enabled:true,state:'stopping; resume queued'},
        {account:'banker',enabled:true,state:'waiting offline: no nearby owned cargo or payout'},
        {account:'blocked',enabled:true,state:'ended: blocked'}, {account:'paused',enabled:true,state:'paused: stop file'},
        {account:'disabled',enabled:false,state:'waiting: maxBots'},
    ]};
    expect(capacityState(sw,10,2000)).toEqual({at:1000,fresh:true,active:3,cap:6,queued:3,freeGB:10,floorGB:8,pendingReserveGB:1,headroomGB:1});
    const stale=capacityState(sw,10,31_001);
    expect(stale.fresh).toBe(false);expect(stale.active).toBeNull();expect(stale.queued).toBeNull();expect(stale.headroomGB).toBeNull();
    expect(capacityState({...sw,externalRunning:undefined,pendingReserveGB:undefined},10,2000).active).toBeNull();
    expect(capacityState(null,10,2000).headroomGB).toBeNull();
    // The floor is the swarm's own: the larger of 4 GiB (FREE_FLOOR_GB) and the plan's minFreeGB. A plan of 4 with
    // 6.4 GiB free has room for a start, and the page must not show it as blocked.
    expect(capacityState({...sw,minFreeGB:5.5},8.5,2000)).toMatchObject({floorGB:5.5,headroomGB:2});
    expect(capacityState({...sw,minFreeGB:4,pendingReserveGB:0},6.5,2000)).toMatchObject({floorGB:4,headroomGB:2.5});
    expect(capacityState({...sw,minFreeGB:4},4.5,2000)).toMatchObject({floorGB:4,headroomGB:-0.5});
    expect(capacityState({...sw,minFreeGB:2},10,2000).floorGB).toBe(4);
    expect(capacityState({...sw,minFreeGB:undefined},10,2000).floorGB).toBe(4);
});

import {accountJobRows} from './collection';
test('grouped swarm assignments reach each account without undefined identities',()=>{
 const rows=accountJobRows([{accounts:['Worker','worker','Courier'],enabled:true,state:'waiting: maxBots',script:'scripts/order.ts'},null,{accounts:[undefined,4,'../secret']},{account:'Solo',accounts:['Solo','Other']}]);
 expect(rows.map(r=>r.account)).toEqual(['Worker','Courier','Solo','Other']);expect(rows[0].script).toBe('scripts/order.ts');
 expect(capacityState({at:1000,jobs:[{accounts:['Worker','Courier'],enabled:true,state:'waiting: maxBots'}]},12,2000).queued).toBe(2);
 expect(accountJobRows(null)).toEqual([]);
});

test('swarmSummaryView forwards pendingStarts alongside pendingReserveGB and pendingStartup', () => {
    expect(swarmSummaryView(null)).toBeNull();
    expect(swarmSummaryView({
        at: 1000,
        freeGB: 10.2,
        running: 7,
        externalRunning: 1,
        pendingStartup: 0.3,
        pendingStarts: 2,
        pendingReserveGB: 0.55,
        minFreeGB: 4,
        maxBots: 29,
        jobs: [{}, {}, {}],
    })).toEqual({
        at: 1000,
        freeGB: 10.2,
        running: 7,
        externalRunning: 1,
        pendingStartup: 0.3,
        pendingStarts: 2,
        pendingReserveGB: 0.55,
        minFreeGB: 4,
        maxBots: 29,
        jobs: 3,
    });
    expect(swarmSummaryView({ at: 1000, freeGB: 8, running: 0, maxBots: 10, jobs: [] })).toEqual({
        at: 1000,
        freeGB: 8,
        running: 0,
        externalRunning: null,
        pendingStartup: null,
        pendingStarts: null,
        pendingReserveGB: null,
        minFreeGB: null,
        maxBots: 10,
        jobs: 0,
    });
});
