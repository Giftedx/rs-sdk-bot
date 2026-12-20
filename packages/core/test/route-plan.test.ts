import {expect,test} from 'bun:test';
import {resolve} from 'node:path';

// Bound concurrent Bun probe spawns so timer-sensitive assertions never hit CPU starvation on 2-vCPU CI runners,
// while letting the two long-sleep probes overlap with all fast probes.
const MAX_CONCURRENT_PROBES = process.platform === 'win32' ? 3 : 4;
let activeProbes = 0;
const probeWaiters: Array<() => void> = [];
async function withProbeSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (activeProbes >= MAX_CONCURRENT_PROBES) await new Promise<void>(r => probeWaiters.push(r));
    activeProbes++;
    try {
        return await fn();
    } finally {
        activeProbes--;
        probeWaiters.shift()?.();
    }
}

test.concurrent('planTripOffThreadOutcome distinguishes unavailable, timeout, budget, and no_route statuses', async () => withProbeSlot(async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let mode = 'no_route';
        let comparisons = 0;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async () => {
                if (mode === 'slow') await Bun.sleep(150);
                if (mode === 'altar' || mode === 'cached-altar') {
                    comparisons++;
                    if (comparisons === 1) return Response.json({ plan: { cost: 67, legs: [] } });
                    if (mode === 'altar') await Bun.sleep(900);
                    return Response.json({ plan: { cost: 66, legs: [] } });
                }
                if (mode === 'cold') await Bun.sleep(3000);
                if (mode === 'warm') return Response.json({ plan: { cost: 239, legs: [] }, timing: { cached: true } });
                if (mode === 'bad_json') return new Response('not-json', { status: 500 });
                if (mode === 'budget') return Response.json({ plan: null, reason: 'budget' });
                return Response.json({ plan: null, reason: 'no_route' });
            },
        });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            routeServiceRevAsync: async () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => {},
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        process.env.ROUTE_SERVICE = '1';
        process.env.RS_HOST_POOL = '1';
        process.env.ROUTE_SERVICE_WAIT_MS = '0';
        const { planTripOffThreadOutcome } = await import('./packages/core/src/route-plan');
        const from = { x: 1, z: 1, level: 0 }, to = { x: 9, z: 9, level: 0 };

        assert.deepEqual(await planTripOffThreadOutcome(from, to, { skills: {} }), { plan: null, status: 'no_route' });
        mode = 'budget';
        assert.deepEqual(await planTripOffThreadOutcome(from, to, { skills: {} }), { plan: null, status: 'budget' });
        mode = 'slow';
        assert.deepEqual(await planTripOffThreadOutcome(from, to, { skills: {} }, undefined, 1000, 0, { timeoutMs: 40 }), { plan: null, status: 'timeout' });
        process.env.IRONMAN_LIVE_STAGE = '1';
        mode = 'cold';
        const { coldTripScope } = await import('./packages/core/src/route-plan');
        const { pickBestAltarAsync, PRAYER_ALTARS } = await import('./packages/core/src/altar-catalog');
        const coldAltar = {};
        const lum = () => pickBestAltarAsync({ offThread: true }, { x: 3224, z: 3202, level: 0 },
            { skills: {}, items: [], varps: {} }, { altars: PRAYER_ALTARS.filter(a => a.name === 'Lumbridge Church Altar') });
        const delayed = coldTripScope.run(coldAltar, lum);
        const start = performance.now();
        assert.deepEqual(await planTripOffThreadOutcome(from, to, { skills: {} }, undefined, 45000), { plan: null, status: 'timeout' });
        assert.ok(performance.now() - start < 2800);
        assert.equal(await delayed, null);
        assert.equal(coldAltar.trip.key, '3224,3202,0,3243,3206,0');
        mode = 'warm';
        assert.equal(await coldAltar.trip.prepare(), 'ok');
        assert.deepEqual(await planTripOffThreadOutcome(from, to, { skills: {} }), { plan: { cost: 239, legs: [] }, status: 'ok', timing: { cached: true } });
        mode = 'altar';
        const altars = PRAYER_ALTARS.filter(a => ['East Ardougne Church Altar', 'Lumbridge Church Altar'].includes(a.name));
        const pick = () => pickBestAltarAsync({ offThread: true }, { x: 2615, z: 3332, level: 0 }, { skills: {}, items: [], varps: {} }, { altars });
        const comparison = {};
        assert.equal((await coldTripScope.run(comparison, pick))?.plan.cost, 67);
        assert.equal(comparison.trip, undefined);
        assert.equal(comparisons, 2);
        mode = 'cached-altar';
        comparisons = 0;
        assert.equal((await pick())?.plan.cost, 66);
        mode = 'altar';
        delete process.env.IRONMAN_LIVE_STAGE;
        comparisons = 0;
        assert.equal((await pick())?.plan.cost, 66);
        assert.equal(comparisons, 2);
        mode = 'bad_json';
        assert.deepEqual(await planTripOffThreadOutcome(from, to, { skills: {} }, undefined, 1000, 0, { timeoutMs: 1000 }), { plan: null, status: 'unavailable' });
        server.stop(true);
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).toContain('ROUTE_SERVICE_POOL_NO_LOCAL_WASM');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
}));

// From 2527,3413 Lumbridge Church took the whole live wait and East Ardougne Church (0.1 s) was never tried (route
// chain 50055993284). An altar whose live wait runs out gives way to the next altar, not to the runner.
test.concurrent('an altar whose live plan wait runs out gives way to the next altar', async () => withProbeSlot(async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let requests = 0;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async req => {
                requests++;
                const body = await req.json();
                if (body.to?.x === 3243) await Bun.sleep(3000);
                return Response.json({ plan: { cost: 164, legs: [] } });
            },
        });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            routeServiceRevAsync: async () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => {},
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        process.env.ROUTE_SERVICE = '1';
        process.env.RS_HOST_POOL = '1';
        process.env.ROUTE_SERVICE_WAIT_MS = '0';
        process.env.IRONMAN_LIVE_STAGE = '1';
        const { coldTripScope } = await import('./packages/core/src/route-plan');
        const { pickBestAltarAsync, PRAYER_ALTARS } = await import('./packages/core/src/altar-catalog');
        const altars = PRAYER_ALTARS.filter(a => ['East Ardougne Church Altar', 'Lumbridge Church Altar'].includes(a.name));
        const scope = {};
        const start = performance.now();
        const picked = await coldTripScope.run(scope, () => pickBestAltarAsync({ offThread: true }, { x: 3224, z: 3202, level: 0 },
            { skills: {}, items: [], varps: {} }, { altars }));
        assert.equal(picked?.altar.name, 'East Ardougne Church Altar');
        assert.equal(picked?.plan.cost, 164);
        assert.equal(scope.trip, undefined);
        assert.ok(requests >= 2);
        assert.ok(performance.now() - start < 2800, 'one live wait, then the next altar');
        server.stop(true);
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).not.toContain('AssertionError');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
}));

test.concurrent('ROUTE_PLAN_DELAY_MS holds a walk plan back like a queued live service, but not a low-priority prewarm plan', async () => withProbeSlot(async () => {
    const { planDelayMs } = await import('../src/route-plan');
    expect(planDelayMs({})).toBe(0);
    expect(planDelayMs({ ROUTE_PLAN_DELAY_MS: '' })).toBe(0);
    expect(planDelayMs({ ROUTE_PLAN_DELAY_MS: '2500' })).toBe(2500);
    expect(() => planDelayMs({ ROUTE_PLAN_DELAY_MS: '-1' })).toThrow('ROUTE_PLAN_DELAY_MS');
    expect(() => planDelayMs({ ROUTE_PLAN_DELAY_MS: '30001' })).toThrow('ROUTE_PLAN_DELAY_MS');
    expect(() => planDelayMs({ ROUTE_PLAN_DELAY_MS: '1.5' })).toThrow('ROUTE_PLAN_DELAY_MS');
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async () => Response.json({ plan: { cost: 5, legs: [] } }) });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            routeServiceRevAsync: async () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => {},
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        process.env.ROUTE_SERVICE = '1';
        process.env.RS_HOST_POOL = '1';
        process.env.ROUTE_SERVICE_WAIT_MS = '0';
        process.env.ROUTE_PLAN_DELAY_MS = '400';
        const { planTripOffThreadOutcome } = await import('./packages/core/src/route-plan');
        const from = { x: 1, z: 1, level: 0 }, to = { x: 9, z: 9, level: 0 };
        let t = performance.now();
        assert.equal((await planTripOffThreadOutcome(from, to, { skills: {} })).status, 'ok');
        assert.ok(performance.now() - t >= 390, 'walk plan held back');
        t = performance.now();
        assert.equal((await planTripOffThreadOutcome(from, to, { skills: {} }, undefined, undefined, 0, { priority: 'low' })).status, 'ok');
        assert.ok(performance.now() - t < 300, 'prewarm plan not held back');
        server.stop(true);
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).not.toContain('AssertionError');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
}));

test.concurrent('route planning cancels the caller and stops a worker with no surviving requests',async()=>withProbeSlot(async()=>{
 const probe=`
  import assert from 'node:assert/strict';
  import {executionContext} from './vendor/rs-sdk/sdk/execution-context';
  const workers=[];
  globalThis.Worker=class {
   constructor(){workers.push(this);this.requests=[];this.terminated=false;}
   ref(){} unref(){}
   postMessage(request){this.requests.push(request);}
   terminate(){this.terminated=true;}
   reply(id,plan){this.onmessage({data:{id,plan}});}
  };
  const {planTripOffThread}=await import('./packages/core/src/route-plan');
  const from={x:1,z:1,level:0},to={x:5,z:5,level:0};
  const plan=controller=>executionContext.run({signal:controller.signal},()=>planTripOffThread(from,to,{}));
  const stopped=new AbortController(),active=new AbortController();
  const cancelled=plan(stopped).catch(e=>e.message),survivor=plan(active),first=workers[0];
  assert.equal(workers.length,1);
  stopped.abort(Error('caller stopped'));
  assert.equal(await Promise.race([cancelled,Bun.sleep(100).then(()=>null)]),'caller stopped');
  assert.equal(first.terminated,false);
  first.reply(first.requests[0].id,{cost:99,legs:[]});
  first.reply(first.requests[1].id,{cost:2,legs:[]});
  assert.equal((await survivor).cost,2);

  const last=new AbortController(),pending=plan(last).catch(e=>e.message);
  last.abort(Error('last caller stopped'));
  assert.equal(await pending,'last caller stopped');
  assert.equal(first.terminated,true);

  await assert.rejects(plan(last),/last caller stopped/);
  assert.equal(workers.length,1);
  const later=plan(new AbortController()),second=workers[1];
  first.onerror({message:'late error from stopped worker'});
  second.reply(second.requests[0].id,{cost:3,legs:[]});
  assert.equal((await later).cost,3);
 `;
 const child=Bun.spawn([process.execPath,'-e',probe],{cwd:resolve(import.meta.dir,'../../..'),stdout:'pipe',stderr:'pipe',windowsHide:true});
 const deadline=setTimeout(()=>child.kill(),5000);
 try{
  const [code,stderr]=await Promise.all([child.exited,new Response(child.stderr).text()]);
  expect(stderr).toBe('');expect(code).toBe(0);
 }finally{clearTimeout(deadline);}
}));

test.concurrent('route worker can retry after native initialization fails',async()=>withProbeSlot(async()=>{
 const probe=`
  import assert from 'node:assert/strict';
  import {mock} from 'bun:test';
  import {resolve} from 'node:path';
  let loads=0;
  mock.module(resolve('packages/core/src/pathcache.ts'),()=>({loadPathfinding:async()=>{if(++loads===1)throw Error('native initialization failed');}}));
  mock.module(resolve('packages/core/src/world.ts'),()=>({rsPathLength:async()=>()=>1,createWorld:()=>({}),doorBlock:()=>{},doorBlocks:()=>{},getKnownDoorFacts:()=>[],withNpcBlocks:()=>{},pathWork:{measured:0,measureMs:0,labelBuilds:0,labelMs:0}}));
  mock.module(resolve('packages/core/src/trip.ts'),()=>({planTrip:()=>({cost:7,legs:[]})}));
  const messages=[];
  globalThis.self={onmessage:null,postMessage:message=>messages.push(message)};
  await import('./packages/core/src/route-worker');
  const data={from:{x:1,z:1,level:0},to:{x:2,z:2,level:0},acct:{}};
  await self.onmessage({data:{...data,id:1}});
  assert.match(messages[0].error,/native initialization failed/);
  await self.onmessage({data:{...data,id:2}});
  const {timing,...reply}=messages[1];
  assert.deepEqual(reply,{id:2,plan:{cost:7,legs:[]}});
  assert.equal(typeof timing.worldMs,'number');assert.equal(typeof timing.searchMs,'number');assert.equal(timing.legsMeasured,0);
  assert.equal(loads,2);
 `;
 const child=Bun.spawn([process.execPath,'-e',probe],{cwd:resolve(import.meta.dir,'../../..'),stdout:'pipe',stderr:'pipe',windowsHide:true});
 const deadline=setTimeout(()=>child.kill(),5000);
 try{
  const [code,stdout,stderr]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
  expect({code,stdout,stderr}).toEqual({code:0,stdout:'',stderr:''});
 }finally{clearTimeout(deadline);}
}));

test.concurrent('planTripOffThread transfers SharedLabels once per worker lifecycle and re-sends after worker restart',async()=>withProbeSlot(async()=>{
 const probe=`
  import assert from 'node:assert/strict';
  import {labelAreas,shareLabels,attachSharedLabels} from './packages/core/src/components';
  const labels=labelAreas([[0,0,0]],()=>true,()=>true);
  const shared=shareLabels(labels);
  assert.ok(shared);
  attachSharedLabels(shared);
  const workers=[];
  globalThis.Worker=class {
   constructor(){workers.push(this);this.requests=[];}
   ref(){} unref(){} terminate(){}
   postMessage(req){this.requests.push(req);queueMicrotask(()=>this.onmessage({data:{id:req.id,plan:{cost:1,legs:[]}}}));}
  };
  const {planTripOffThread}=await import('./packages/core/src/route-plan');
  const from={x:1,z:1,level:0},to={x:5,z:5,level:0},acct={skills:{},varps:{},items:[]};
  await planTripOffThread(from,to,acct);
  await planTripOffThread(from,to,acct);
  assert.ok(workers[0].requests[0].sharedAreas);
  assert.equal(workers[0].requests[1].sharedAreas,undefined);
  workers[0].onerror({message:'restart'});
  await planTripOffThread(from,to,acct);
  assert.ok(workers[1].requests[0].sharedAreas);
 `;
 const child=Bun.spawn([process.execPath,'-e',probe],{cwd:resolve(import.meta.dir,'../../..'),stdout:'pipe',stderr:'pipe',windowsHide:true});
 const deadline=setTimeout(()=>child.kill(),5000);
 try{
  const [code,stdout,stderr]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
  expect({code,stdout,stderr}).toEqual({code:0,stdout:'',stderr:''});
 }finally{clearTimeout(deadline);}
}));

test.concurrent('same-tile and within-tolerance plans and queries short-circuit without HTTP or Worker spawns', async () => withProbeSlot(async () => {
    const probe = `
        import assert from 'node:assert/strict';
        let workerStarts = 0;
        let fetchCalls = 0;
        globalThis.Worker = class { constructor() { workerStarts++; } };
        globalThis.fetch = async () => { fetchCalls++; throw Error('must not fetch'); };
        process.env.ROUTE_SERVICE = '1';
        const { planTripOffThread } = await import('./packages/core/src/route-plan');
        const { queryRouteOffThread } = await import('./packages/core/src/route-query');
        const p1 = await planTripOffThread({ x: 2655, z: 3283, level: 0 }, { x: 2655, z: 3283, level: 0 }, {});
        assert.deepEqual(p1, { cost: 0, legs: [] });
        const p2 = await planTripOffThread({ x: 2655, z: 3283, level: 0 }, { x: 2657, z: 3284, level: 0 }, {}, undefined, 15000, 2);
        assert.deepEqual(p2, { cost: 0, legs: [] });
        const q1 = await queryRouteOffThread({ kind: 'walk-plan', level: 0, from: { x: 2655, z: 3283 }, to: { x: 2655, z: 3283 }, blocks: [], acct: {}, profile: {} });
        assert.deepEqual(q1, []);
        const q2 = await queryRouteOffThread({ kind: 'sdk-find-path', from: { x: 2655, z: 3283, level: 0 }, to: { x: 2655, z: 3283 } });
        assert.deepEqual(q2, { success: true, waypoints: [], reachedDestination: true });
        assert.equal(workerStarts, 0);
        assert.equal(fetchCalls, 0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: '', stderr: '' });
    } finally { clearTimeout(deadline); }
}));

test.concurrent('planTripOffThread enforces hard client wall-clock timeout even while /plan streams heartbeat spaces', async () => withProbeSlot(async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let workers = 0;
        globalThis.Worker = class { constructor() { workers++; } };
        let reqs = 0;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async req => {
                const n = ++reqs;
                if (n === 1) {
                    const space = new Uint8Array([0x20]);
                    return new Response(new ReadableStream({
                        start(c) {
                            const iv = setInterval(() => { try { c.enqueue(space); } catch { clearInterval(iv); } }, 15);
                            req.signal.addEventListener('abort', () => clearInterval(iv), { once: true });
                        },
                    }), { headers: { 'content-type': 'application/json' } });
                }
                return Response.json({ plan: { cost: 9, legs: [] } });
            },
        });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => { throw Error('no launch'); },
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        process.env.ROUTE_SERVICE = '1';
        const { planTripOffThread, planClientTimeoutMs, MAX_PLAN_TIMEOUT_MS } = await import('./packages/core/src/route-plan');
        assert.equal(planClientTimeoutMs(15_000), 25_000);
        assert.equal(planClientTimeoutMs(500_000), MAX_PLAN_TIMEOUT_MS);
        const t0 = performance.now();
        const hung = await planTripOffThread({ x: 1, z: 1, level: 0 }, { x: 9, z: 9, level: 0 }, {}, undefined, 1000, 0, { timeoutMs: 80 });
        const elapsed = performance.now() - t0;
        assert.equal(hung, null);
        assert.ok(elapsed < 1000, 'client timeout should abort promptly, got ' + elapsed);
        assert.equal(workers, 0, 'timeout should not spawn a local fallback worker');
        // A single plan timeout must not trip the circuit breaker for the next request.
        const next = await planTripOffThread({ x: 1, z: 1, level: 0 }, { x: 9, z: 9, level: 0 }, {}, undefined, 1000, 0, { timeoutMs: 1000 });
        assert.deepEqual(next, { cost: 9, legs: [] });
        assert.equal(reqs, 2);
        server.stop(true);
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).toBe('');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
}));
