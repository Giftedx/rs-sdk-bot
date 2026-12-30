import { test, expect } from 'bun:test';
import { expandPath, walkPath, applyKnownDoorBlocks, doorOutsideSafeOpLocBounds, type PathDeps, type PathLoc, type PathTile } from '../src/walk';

// A straight east-west road at z=3200. The fake bot runs 2 tiles per tick toward its last click. A shut door at
// doorX blocks the road until a loc click opens it; the open takes effect `openDelay` ticks after the bot
// stands next to it.
function road(opts: { doorX?: number; openDelay?: number; stallAt?: number } = {}) {
    let x = 3000, clickX = 3000, tick = 0;
    let doorShut = opts.doorX !== undefined;
    let doorClickAt = -1, besideSince = -1;
    let stalled = false;
    const inputs: { tick: number; what: string }[] = [];
    const listeners = new Set<() => void>();
    const door: PathLoc = { x: opts.doorX ?? 0, z: 3200, id: 1597, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
    const deps: PathDeps = {
        pos: () => ({ x, z: 3200, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: tx => { clickX = tx; doorClickAt = -1; inputs.push({ tick, what: `walk ${tx}` }); },
        interactLoc: l => { clickX = l.x - 1; doorClickAt = tick; inputs.push({ tick, what: `open ${l.x}` }); },
        locs: () => (doorShut ? [door] : []),
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
    };
    const step = () => {
        tick++;
        // A stall: the bot loses its route once (as when a click is dropped) and stands until the next click.
        if (opts.stallAt !== undefined && x >= opts.stallAt && !stalled) { stalled = true; clickX = x; }
        const limit = doorShut && opts.doorX !== undefined ? opts.doorX - 1 : Infinity;
        for (let k = 0; k < 2; k++) {
            const nx = x + Math.sign(clickX - x);
            if (nx === x || nx > limit) break;
            x = nx;
        }
        if (doorShut && doorClickAt >= 0 && x === opts.doorX! - 1) {
            if (besideSince < 0) besideSince = tick;
            if (tick - besideSince >= (opts.openDelay ?? 1)) doorShut = false;
        }
        for (const l of [...listeners]) l();
    };
    return { deps, step, inputs, at: () => x, tick: () => tick, doorShut: () => doorShut };
}

async function run(w: ReturnType<typeof road>, to: number, maxSteps = 200) {
    const p = walkPath(w.deps, [{ x: to, z: 3200, tol: 1 }]);
    for (let i = 0; i < maxSteps; i++) {
        const r = await Promise.race([p, Promise.resolve(null)]);
        if (r) return r;
        w.step();
    }
    return p;
}

test('a named openable chest on the route is not opened as a door',async()=>{
 const w=road();w.deps.locs=()=>[{id:2566,name:'Chest',x:3010,z:3200,optionsWithIndex:[{text:'Open',opIndex:1}]}];
 const r=await run(w,3030);expect(r.ok).toBe(true);expect(r.doors).toBe(0);
 expect(w.inputs.some(i=>i.what.startsWith('open'))).toBe(false);
});

test('a shut secret wall on the route opens as a door: Elvarg lair exit', async () => {
    const w = road({ doorX: 3010 });
    const wall = { id: 2606, name: 'Wall', x: 3010, z: 3200, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
    w.deps.locs = () => (w.doorShut() ? [wall] : []);
    const r = await run(w, 3030);
    expect(r.ok).toBe(true);
    expect(r.doors).toBe(1);
    expect(w.inputs.some(i => i.what === 'open 3010')).toBe(true);
});

test('expandPath turns straight and diagonal corners into single tiles', () => {
    expect(expandPath({ x: 0, z: 0 }, [{ x: 2, z: 2 }, { x: 4, z: 2 }])).toEqual([{ x: 1, z: 1 }, { x: 2, z: 2 }, { x: 3, z: 2 }, { x: 4, z: 2 }]);
});

test('walkPath clicks ahead before the route runs out, so the bot gains 2 tiles every tick', async () => {
    const w = road();
    const r = await run(w, 3100);
    expect(r.ok).toBe(true);
    expect(r.still).toBe(0);
    // 100 tiles at 2 per tick, goal tolerance 1.
    expect(r.ticks).toBeLessThanOrEqual(50);
    // About one click per 7 tiles of running, never one per tile.
    expect(r.clicks).toBeLessThan(20);
    // Never more than one input in one tick.
    const perTick = new Map<number, number>();
    for (const i of w.inputs) perTick.set(i.tick, (perTick.get(i.tick) ?? 0) + 1);
    expect(Math.max(...perTick.values())).toBe(1);
});

test('a cast that delays the player costs the walk no tick and sees no click before the delay ends', async () => {
    const plain = await run(road(), 3200);
    const w = road();
    const casts: { tick: number; x: number }[] = [];
    w.deps.weave = left => {
        if (left < 6) return 0;
        casts.push({ tick: w.tick(), x: w.at() });
        return 5;
    };
    const r = await run(w, 3200);
    expect(r.ok).toBe(true);
    expect(r.ticks).toBe(plain.ticks);
    expect(r.still).toBe(0);
    expect(casts.length).toBeGreaterThanOrEqual(10);
    // The edge of a map square queues a script that holds a delayed player, from the tick of the crossing on. The edges
    // of this road stand at 3008, 3072 and 3136.
    for (const c of casts) expect(new Set([c.x - 2, c.x, c.x + 10].map(x => x >> 6)).size, `cast at ${c.x}`).toBe(1);
    for (const c of casts) expect(w.inputs.filter(i => i.tick >= c.tick && i.tick < c.tick + 5)).toEqual([]);
});

test('open ground, where the client search ends 10 steps away, still gives a cast its 12 tiles', async () => {
    const w = road(), probes: (number | undefined)[] = [];
    // canReachLocal looks at 400 tiles unless the caller asks for more: a square of 10 steps in the open.
    w.deps.reach = (to, opts) => { probes.push(opts?.maxTiles); return Math.abs(to.x - w.at()) <= (Math.sqrt(opts?.maxTiles ?? 400) - 1) / 2; };
    let casts = 0;
    w.deps.weave = left => { if (left < 6) return 0; casts++; return 5; };
    const r = await run(w, 3200);
    expect(r.ok).toBe(true);
    expect(casts).toBeGreaterThanOrEqual(10);
    expect(r.clicks).toBeLessThan(30);
    // A walk with no cast keeps the cheap search.
    probes.length = 0;
    w.deps.weave = undefined;
    const plain = road();
    plain.deps.reach = (_to, opts) => { probes.push(opts?.maxTiles); return true; };
    await run(plain, 3200);
    expect(new Set(probes)).toEqual(new Set([undefined]));
});

test('no cast starts beside a hunter, in a fight, in the Wilderness, on tiles that cost Hitpoints or before a shut door', async () => {
    for (const block of [
        (d: PathDeps) => { d.hunters = () => [{ x: 3040, z: 3230, r: 3 }]; },
        (d: PathDeps) => { d.inCombat = () => true; },
        (d: PathDeps) => { d.inWilderness = () => true; },
        (d: PathDeps) => { d.danger = () => ({ verdict: 'clear', start: false, summary: { zone: 'trolls', damage: 12, need: 0, needHeal: 0 } }) as never; },
        (d: PathDeps) => { d.locs = () => [{ x: 3012, z: 3200, id: 1597, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }]; },
    ]) {
        const w = road();
        let casts = 0;
        block(w.deps);
        w.deps.weave = () => { casts++; return 5; };
        const p = walkPath(w.deps, [{ x: 3020, z: 3200, tol: 1 }]);
        for (let i = 0; i < 8; i++) { await Promise.resolve(); w.step(); }
        expect(casts).toBe(0);
        void p;
    }
});

test('walkPath opens a shut door on the path and clicks past it on the tick it opens', async () => {
    const w = road({ doorX: 3030, openDelay: 1 });
    const r = await run(w, 3060);
    expect(r.ok).toBe(true);
    expect(r.doors).toBe(1);
    expect(w.doorShut()).toBe(false);
    const open = w.inputs.find(i => i.what === 'open 3030')!;
    const after = w.inputs.find(i => i.tick > open.tick && i.what.startsWith('walk'))!;
    expect(after).toBeDefined();
    // 60 tiles = 30 ticks; the door may cost 2 ticks, never a timer wait.
    expect(r.ticks).toBeLessThanOrEqual(33);
});

test('walkPath clicks again after one tick without a step', async () => {
    const w = road({ stallAt: 3020 });
    const r = await run(w, 3060);
    expect(r.ok).toBe(true);
    expect(r.still).toBeLessThanOrEqual(1);
});

test('walkPath gives up long before its budget when the bot cannot move', async () => {
    const w = road();
    w.deps.walk = () => {};
    const r = await run(w, 3100, 400);
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/no step for 30 ticks/);
});

test('walkPath walks a straight line when the planner finds no path from a tile it calls blocked', async () => {
    const w = road();
    w.deps.plan = () => [];
    const r = await run(w, 3040);
    expect(r.ok).toBe(true);
    expect(r.ticks).toBeLessThanOrEqual(21);
});

// Explicit client refusals are different from a dispatched move that has not arrived yet.
function rejectedRoad(walk: (call: number, move: (x: number) => void) => unknown) {
    let x = 3000, calls = 0;
    const listeners = new Set<() => void>();
    const deps: PathDeps = {
        pos: () => ({ x, z: 3200, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: () => walk(++calls, next => { x = next; }),
        interactLoc: () => {}, locs: () => [], plan: (_level, _from, to) => [to],
    };
    return { deps, calls: () => calls, step: () => { for (const cb of [...listeners]) cb(); } };
}
async function driveRejections(w: ReturnType<typeof rejectedRoad>, afterStep?: (tick: number) => void) {
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const pending = walkPath(w.deps, [{ x: 3050, z: 3200, tol: 0 }], { maxTicks: 30 }).then(r => { result = r; return r; });
    for (let tick = 0; tick < 35 && !result; tick++) {
        await Promise.resolve(); await Promise.resolve();
        w.step(); afterStep?.(tick);
        await Promise.resolve(); await Promise.resolve();
    }
    return pending;
}
const rejected = { success: false, phase: 'validation', reason: 'client_rejected', message: 'Failed to walk' };

for (const asyncReply of [false, true]) test(`three ${asyncReply ? 'async' : 'sync'} client walk refusals stop before the tick budget`, async () => {
    const w = rejectedRoad(() => asyncReply ? Promise.resolve(rejected) : rejected);
    const r = await driveRejections(w);
    expect(r.ok).toBe(false);
    expect(w.calls()).toBe(3);
    expect(r.repaths).toBe(1);
    expect(r.ticks).toBeLessThanOrEqual(3);
    expect(r.detail).toContain('walk rejected 3 times');
    expect(r.detail).toContain('start=3000,3200,0 at=3000,3200,0 target=');
    expect(r.detail).toContain('client_rejected');
});

for (const asyncReply of [false, true]) test(`three ${asyncReply ? 'promise errors' : 'thrown dispatch errors'} produce a bounded diagnostic`, async () => {
    const w = rejectedRoad(() => {
        if (asyncReply) return Promise.reject(new Error('dispatch failed'));
        throw new Error('dispatch failed');
    });
    const r = await driveRejections(w);
    expect(w.calls()).toBe(3);
    expect(r.detail).toContain('exception');
    expect(r.detail).toContain('dispatch failed');
});

test('actual movement resets the count; two refusals per position do not accumulate across positions', async () => {
    const w = rejectedRoad((call, move) => {
        if (call === 3) { move(3001); return { success: true }; }
        if (call === 6) { move(3050); return { success: true }; }
        return rejected;
    });
    const r = await driveRejections(w);
    expect(r.ok).toBe(true);
    expect(w.calls()).toBe(6);
});

test('a delayed rejection from before movement cannot poison the new position', async () => {
    let release: ((value: typeof rejected) => void) | undefined;
    const w = rejectedRoad((call, move) => {
        if (call === 1) return new Promise(resolve => { release = resolve; });
        if (call === 2) { move(3001); return { success: true }; }
        if (call === 5) { move(3050); return { success: true }; }
        return rejected;
    });
    const r = await driveRejections(w, tick => { if (tick === 1) release?.(rejected); });
    expect(r.ok).toBe(true);
    expect(w.calls()).toBe(5);
});

test('two transient client refusals still allow a later move and delayed door opening', async () => {
    const w = road({ doorX: 3030, openDelay: 3 });
    const original = w.deps.walk;
    let refused = 0;
    w.deps.walk = (x, z) => ++refused <= 2 ? rejected : original(x, z);
    const r = await run(w, 3060);
    expect(r.ok).toBe(true);
    expect(r.doors).toBe(1);
    expect(w.doorShut()).toBe(false);
});


test('an async refusal arriving after the normal still replan does not add a second replan', async () => {
    const w = rejectedRoad(() => Promise.resolve(rejected));
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const pending = walkPath(w.deps, [{ x: 3020, z: 3200, tol: 1 }, { x: 3050, z: 3200, tol: 0 }], { maxTicks: 50 }).then(r => { result = r; return r; });
    for (let tick = 0; tick < 60 && !result; tick++) { w.step(); await Promise.resolve(); }
    const r = await pending;
    expect(w.calls()).toBe(3);
    expect(r.repaths).toBe(1);
    expect(r.detail).toContain('walk rejected 3 times');
});

test('session door policy is near-leg, same-floor and uses observed current skills/items with unknown quests', () => {
    const blocked:string[]=[];
    const sdk={getState:()=>({skills:[{name:'Thieving',baseLevel:50,level:99}],inventory:[{name:'Brass key',count:1}],varps:{quest:99}}),
        blockDoorTemporarily:(level:number,x:number,z:number)=>{blocked.push(`${x},${z},${level}`);return true;}};
    const door=(x:number,kind:string,need:any={},level=0)=>({id:x,loc:'Door',x,z:3304,level,kind,need,trigger:'Open',src:'fixture'});
    const doors=[door(2674,'one_way'),{...door(2674,'one_way'),z:3305},door(2675,'open'),
        door(2676,'skill',{skill:'thieving',level:40}),door(2677,'skill',{skill:'thieving',level:60}),
        door(2678,'key',{item:'brass_key'}),door(2679,'key',{item:'other_key'}),door(2680,'quest',{varp:'quest'}),
        door(2800,'locked'),door(2681,'locked',{},1)];
    const policy=applyKnownDoorBlocks(sdk,0,{x:2670,z:3304},{x:2690,z:3304},doors);
    expect(policy.map(d=>`${d.x},${d.z},${d.level}`)).toEqual(['2674,3304,0','2674,3305,0','2679,3304,0','2680,3304,0']);
    expect(blocked).toEqual([]);
});

test('two-sided locked gate is observed and blocked one coordinate at a time without endless Open', async () => {
    let pos={x:2670,z:3304,level:0},target={x:2670,z:3304},tick=0;
    const pending:{loc:PathLoc|null}={loc:null};const listeners=new Set<()=>void>(),messages:any[]=[],blocks=new Set<string>(),opened:number[]=[];
    const a:PathLoc={x:2674,z:3304,id:2550,optionsWithIndex:[{text:'Open',opIndex:1}]};
    const b:PathLoc={...a,z:3305,id:2551};const key=(l:{x:number;z:number})=>`${l.x},${l.z}`;
    const deps:PathDeps={pos:()=>pos,onTick:cb=>{listeners.add(cb);return()=>listeners.delete(cb);},
        walk:(x,z)=>{target={x,z};return {success:true};},
        interactLoc:l=>{opened.push(l.id);pending.loc=l;target={x:l.x-1,z:l.z};return {success:true};},
        locs:()=>[a,b],messages:()=>messages,
        blockDoor:(_level,l)=>{blocks.add(key(l));return true;},doorBlocked:(_level,l)=>blocks.has(key(l)),
        plan:(_level,_from,to)=>blocks.has(key(a))?(blocks.has(key(b))?[]:[{x:2673,z:3305},{x:2680,z:3305},to]):[to]};
    let result:any;const done=walkPath(deps,[{x:2680,z:3304,tol:0}],{maxTicks:100}).then(r=>result=r);
    for(let step=0;step<110&&!result;step++) {
        tick++;for(let k=0;k<2;k++){const nx=pos.x+Math.sign(target.x-pos.x),nz=pos.z+Math.sign(target.z-pos.z);if(nx===2674&&(nz===3304||nz===3305))break;pos.x=nx;pos.z=nz;}
        if(pending.loc&&Math.max(Math.abs(pos.x-pending.loc.x),Math.abs(pos.z-pending.loc.z))<=1){messages.push({text:'This door is locked.',tick,observationId:tick});pending.loc=null;}
        for(const cb of [...listeners])cb();await Promise.resolve();
    }
    await done;expect(result.ok).toBe(false);expect(opened).toEqual([2550,2551]);
    expect(blocks.size).toBe(2);expect(result.repaths).toBe(2);expect(result.ticks).toBeLessThan(20);
    expect(result.detail).toContain('no progress: door');expect(result.detail).toContain('2551');
});

test('a dispatched door that stays closed is bounded even without a refusal message', async () => {
    const w=road({doorX:3030,openDelay:Infinity});const r=await run(w,3060);
    expect(r.ok).toBe(false);expect(r.doors).toBe(3);expect(r.ticks).toBeLessThan(45);
    expect(r.detail).toContain('no progress: door');
});

// totem-started-cakes: the Clock Tower save (2571,3250) opened door 1530 at 2574,3250 on tick 1, and the client
// answered no input until tick 43. Three unanswered Opens blocked the door, the room had no other exit, and every
// bank walk then clicked the straight-line fallback 2583,3264 through the wall (client_rejected).
test('Open clicks the client has not answered do not mark the only door blocked', async () => {
    const w=road({doorX:3010,openDelay:1});let blocks=0,opens=0;const pending:{answer?:()=>void}={};
    const open=w.deps.interactLoc;
    w.deps.interactLoc=(l,op)=>{opens++;return new Promise(res=>{pending.answer=()=>{open(l,op);res({success:true});};});};
    w.deps.blockDoor=()=>{blocks++;return true;};
    const p=walkPath(w.deps,[{x:3060,z:3200,tol:1}]);let r:Awaited<typeof p>|undefined;p.then(v=>r=v);
    for(let i=0;i<200&&!r;i++){if(w.tick()===40&&pending.answer){pending.answer();delete pending.answer;}w.step();await Promise.resolve();await Promise.resolve();}
    expect(r?.ok).toBe(true);expect(opens).toBe(1);expect(blocks).toBe(0);expect(r?.doors).toBe(1);
});

test('door approach and delayed open remain valid; stop during an open never marks it blocked', async () => {
    const w=road({doorX:3030,openDelay:5});const r=await run(w,3060);
    expect(r.ok).toBe(true);expect(r.doors).toBe(1);
    const waiting=road({doorX:3010,openDelay:100});let blocks=0;
    waiting.deps.blockDoor=()=>{blocks++;return true;};
    let result:any;const done=walkPath(waiting.deps,[{x:3040,z:3200,tol:0}],{stop:()=>waiting.tick()>=7}).then(r=>result=r);
    for(let i=0;i<15&&!result;i++){waiting.step();await Promise.resolve();}
    await done;expect(result.detail).toBe('stopped');expect(blocks).toBe(0);
});

test('an old locked message cannot poison a normal door and adjacent unrelated Open is not probed', async () => {
    const normal=road({doorX:3030,openDelay:3});normal.deps.messages=()=>[{text:'This door is locked.',tick:-1,observationId:1}];
    const opened=await run(normal,3060);expect(opened.ok).toBe(true);expect(opened.doors).toBe(1);
    const offPath=road({stallAt:3000});let probes=0;
    offPath.deps.locs=()=>[{x:3000,z:3201,id:2550,optionsWithIndex:[{text:'Open',opIndex:1}]}];
    offPath.deps.interactLoc=()=>{probes++;};
    expect((await run(offPath,3040)).ok).toBe(true);expect(probes).toBe(0);
});

test('edge-aware planned path may run along a blocked wall anchor without opening it', async () => {
    const w=road();let opens=0;
    w.deps.locs=()=>[{x:3030,z:3200,id:2550,optionsWithIndex:[{text:'Open',opIndex:1}]}];
    w.deps.doorBlocked=(_level,l)=>l.x===3030&&l.z===3200;
    w.deps.interactLoc=()=>{opens++;};
    expect((await run(w,3060)).ok).toBe(true);expect(opens).toBe(0);
});
test('empty-planner straight fallback cannot assume a blocked wall anchor is safe', async () => {
    const w=road();w.deps.plan=()=>[];
    w.deps.doorBlocked=(_level,l)=>l.x===3030&&l.z===3200;
    const r=await run(w,3060);
    expect(r.ok).toBe(false);expect(r.ticks).toBe(0);expect(w.inputs).toHaveLength(0);
});

// Ardougne knight house, pinned findLongPath output. Door 1530 at 2650,3305 has its wall on the
// south edge, so the room tiles 2650,3304 and 2651,3304 leave only through it. Each path folds back past the
// door, so several later tiles are as near as the door tile itself.
const HOUSE_CORNERS: Record<string, { x: number; z: number }[]> = {
    '2650,3304>2653,3302': [{x:2650,z:3305},{x:2652,z:3305},{x:2652,z:3303},{x:2653,z:3302}],
    '2651,3304>2653,3302': [{x:2650,z:3304},{x:2650,z:3305},{x:2652,z:3305},{x:2652,z:3303},{x:2653,z:3302}],
    '2650,3304>2654,3283': [{x:2650,z:3305},{x:2648,z:3305},{x:2648,z:3304},{x:2646,z:3304},{x:2644,z:3302},{x:2644,z:3296},
        {x:2645,z:3296},{x:2645,z:3290},{x:2644,z:3289},{x:2644,z:3284},{x:2653,z:3284},{x:2654,z:3283}],
};
function house(start: { x: number; z: number }, reshut = Infinity) {
    const pos = { ...start }, room = (p: { x: number; z: number }) => p.z === 3304 && (p.x === 2650 || p.x === 2651);
    let tick = 0, shut = true, openAt = -1, shutAt = Infinity, route: { x: number; z: number }[] = [];
    const inputs: string[] = [], rejected: string[] = [], listeners = new Set<() => void>();
    const door: PathLoc = { id: 1530, x: 2650, z: 3305, name: 'Door', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
    const deps: PathDeps = {
        tick: () => tick, pos: () => ({ ...pos, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        plan: (_l, from, to) => HOUSE_CORNERS[`${from.x},${from.z}>${to.x},${to.z}`] ?? [to],
        locs: () => shut ? [door] : [],
        interactLoc: () => { inputs.push(`open@${tick}`); openAt = tick + 1; },
        // The client router refuses a room-to-outside click while the only exit is shut.
        walk: (x, z) => {
            inputs.push(`walk ${x},${z}@${tick}`);
            if (shut && room(pos) && !room({ x, z })) { rejected.push(`${x},${z}`); return { success: false, phase: 'validation', reason: 'client_rejected', message: 'Failed to walk' }; }
            route = expandPath(pos, room(pos) && !room({ x, z }) ? [{ x: 2650, z: 3304 }, { x: 2650, z: 3305 }, { x, z }] : [{ x, z }]);
            return { success: true };
        },
    };
    const step = () => {
        tick++;
        if (openAt >= 0 && tick >= openAt) { shut = false; openAt = -1; shutAt = tick + reshut; }
        if (tick >= shutAt) { shut = true; shutAt = Infinity; }
        for (let k = 0; k < 2 && route.length; k++) {
            const n = route[0]!;
            if (shut && room(pos) && !room(n)) break;
            route.shift(); pos.x = n.x; pos.z = n.z;
        }
        for (const l of [...listeners]) l();
    };
    return { deps, step, inputs, rejected, pos };
}

for (const [start, goal] of [[{x:2650,z:3304},{x:2653,z:3302}],[{x:2651,z:3304},{x:2653,z:3302}],[{x:2650,z:3304},{x:2654,z:3283}]] as const)
test(`folded house path from ${start.x},${start.z} opens the first shut door before clicking past it to ${goal.x},${goal.z}`, async () => {
    const h = house(start);
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const done = walkPath(h.deps, [{ ...goal, tol: 0 }], { maxTicks: 80 }).then(r => result = r);
    for (let i = 0; i < 90 && !result; i++) { await Promise.resolve(); h.step(); await Promise.resolve(); }
    const r = await done;
    expect(h.rejected).toEqual([]);
    expect(h.inputs[0]).toMatch(/^open@/);
    expect(r.doors).toBe(1);
    expect(r.ok).toBe(true);
    expect(h.pos).toEqual(goal);
});

// Server doors shut again 3 ticks after opening (open_and_close_doors.rs2 loc_change(inviswall, 3)).
// A faster reshut leaves the bot on the door anchor tile itself; the walker then opens it again, as before.
for (const reshut of [3, 4])
test(`a door that shuts ${reshut} ticks behind the bot is not opened again`, async () => {
    const h = house({ x: 2651, z: 3304 }, reshut);
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const done = walkPath(h.deps, [{ x: 2653, z: 3302, tol: 0 }], { maxTicks: 80 }).then(r => result = r);
    for (let i = 0; i < 90 && !result; i++) { await Promise.resolve(); h.step(); await Promise.resolve(); }
    const r = await done;
    expect(r.ok).toBe(true);
    expect(r.doors).toBe(1);
    expect(h.inputs.filter(i => i.startsWith('open'))).toHaveLength(1);
});

// The bot stands on a gate tile (3000,3200) whose wall is on its west edge. `shipyard`: an Open from the east side
// moves the player out to the west, as the Karamja shipyard gate does (quest_grandtree.rs2 open_shipyard_gate).
function gateTile(shipyard: boolean, id = 2438, name = 'Gate') {
    const pos = { x: 3000, z: 3200 };
    let tick = 0, shut = true, openAt = -1, route: number[] = [];
    const inputs: string[] = [], listeners = new Set<() => void>();
    const gate: PathLoc = { id, x: 3000, z: 3200, name, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
    const crosses = (a: number, b: number) => (a >= 3000) !== (b >= 3000);
    const deps: PathDeps = {
        tick: () => tick, pos: () => ({ ...pos, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        plan: (_l, _f, to) => [to],
        locs: () => shut ? [gate] : [],
        reach: to => !(shut && crosses(pos.x, to.x)),
        interactLoc: () => { inputs.push(`open@${tick}`); if (shipyard && pos.x >= 3000) { pos.x = 2999; route = []; } else openAt = tick + 1; },
        walk: x => {
            inputs.push(`walk ${x}@${tick}`);
            if (shut && crosses(pos.x, x)) return { success: false, phase: 'validation', reason: 'client_rejected', message: 'Failed to walk' };
            route = [];
            for (let c = pos.x; c !== x;) { c += Math.sign(x - c); route.push(c); }
            return { success: true };
        },
    };
    const step = () => {
        tick++;
        if (openAt >= 0 && tick >= openAt) { shut = false; openAt = -1; }
        for (let k = 0; k < 2 && route.length; k++) { if (shut && crosses(pos.x, route[0]!)) break; pos.x = route.shift()!; }
        for (const l of [...listeners]) l();
    };
    return { deps, step, inputs, pos };
}
async function walkFromGate(g: ReturnType<typeof gateTile>, x: number) {
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const done = walkPath(g.deps, [{ x, z: 3200, tol: 0 }], { maxTicks: 40 }).then(r => result = r);
    for (let i = 0; i < 50 && !result; i++) { await Promise.resolve(); g.step(); await Promise.resolve(); }
    return done;
}

test('a walk from either leaf of the Troll Arena opens the blocking passage before walking', async () => {
    for (const id of [3782, 3783, 3785, 3786]) {
        const g = gateTile(false, id, id < 3785 ? 'Arena Entrance' : 'Arena Exit');
        expect((await walkFromGate(g, 2990)).ok).toBe(true);
        expect(g.inputs[0]).toBe('open@0');
        expect(g.inputs.filter(i => i.startsWith('open'))).toHaveLength(1);
    }
});

test('a shut gate on the bot\'s own tile with its wall behind the bot is not opened', async () => {
    const g = gateTile(true);
    const r = await walkFromGate(g, 3010);
    expect(g.inputs.filter(i => i.startsWith('open'))).toEqual([]);
    expect(r.ok).toBe(true);
    expect(g.pos.x).toBe(3010);
});

test('a shut door on the bot\'s own tile that blocks the next path tile is opened', async () => {
    const g = gateTile(false);
    const r = await walkFromGate(g, 2990);
    expect(g.inputs.filter(i => i.startsWith('open'))).toHaveLength(1);
    expect(r.ok).toBe(true);
    expect(g.pos.x).toBe(2990);
});

// Route chain 50675122048 seed 8, Underground Pass witch door (cavewitch_door 3270 on the west edge of 2158,4566):
// walking from 2157,4568 onto 2158,4566 reaches the goal tile without crossing the west wall; opening 3270 during the
// walk teleported into 2157,4566 mid-delay so the quest's own cross() clicked 3270 again from inside and exited.
test('a shut door on the reachable goal tile is not opened, while approaching it from the blocked side still opens it', async () => {
    const gOpen = gateTile(true);
    gOpen.pos.x = 3004;
    const rOpen = await walkFromGate(gOpen, 3000);
    expect(gOpen.inputs.filter(i => i.startsWith('open'))).toEqual([]);
    expect(rOpen.ok).toBe(true);
    expect(rOpen.doors).toBe(0);
    expect(gOpen.pos.x).toBe(3000);

    const gBlocked = gateTile(false);
    gBlocked.pos.x = 2996;
    const rBlocked = await walkFromGate(gBlocked, 3000);
    expect(gBlocked.inputs.filter(i => i.startsWith('open'))).toHaveLength(1);
    expect(rBlocked.ok).toBe(true);
    expect(rBlocked.doors).toBe(1);
    expect(gBlocked.pos.x).toBe(3000);
});

// An open field (or a one-tile road) with a monster standing on the straight line to the goal. The fake client
// walks each click in a straight line, 2 tiles per tick; plan() is a breadth-first search round `avoid`.
function field(opts: { hunter: { x: number; z: number; r: number }; road?: boolean; open?: (x: number, z: number) => boolean; axisFirst?: boolean }) {
    const pos = { x: 3000, z: 3200 };
    let tick = 0, route: PathTile[] = [];
    const listeners = new Set<() => void>();
    const open = opts.open ?? ((x: number, z: number) => x >= 2990 && x <= 3060 && (opts.road ? z === 3200 : z >= 3170 && z <= 3230));
    const deps: PathDeps = {
        pos: () => ({ ...pos, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        // axisFirst: the client walks the longer axis first and the diagonal last, off the straight line.
        walk: (x, z) => {
            const dx = x - pos.x, dz = z - pos.z, run = Math.abs(dx) - Math.abs(dz);
            const bend = run > 0 ? { x: pos.x + Math.sign(dx) * run, z: pos.z } : { x: pos.x, z: pos.z - Math.sign(dz) * run };
            route = opts.axisFirst ? expandPath(pos, [bend, { x, z }]) : expandPath(pos, [{ x, z }]);
        },
        interactLoc: () => {},
        locs: () => [],
        plan: (_l, from, to, avoid = []) => {
            // Open ground with nothing closed: the straight line, as findLongPath gives it.
            if (!avoid.length) return opts.road || from.z === to.z ? [to] : [{ x: to.x, z: from.z }, to];
            const shut = new Set(avoid.map(t => `${t.x},${t.z}`)), key = (x: number, z: number) => `${x},${z}`;
            shut.delete(key(from.x, from.z)); shut.delete(key(to.x, to.z));
            const back = new Map<string, PathTile | null>([[key(from.x, from.z), null]]), queue: PathTile[] = [from];
            while (queue.length) {
                const c = queue.shift()!;
                if (c.x === to.x && c.z === to.z) break;
                for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                    const n = { x: c.x + dx, z: c.z + dz }, k = key(n.x, n.z);
                    if (back.has(k) || !open(n.x, n.z) || shut.has(k)) continue;
                    back.set(k, c); queue.push(n);
                }
            }
            if (!back.has(key(to.x, to.z))) return [];
            const out: PathTile[] = [];
            for (let c: PathTile | null = to; c && !(c.x === from.x && c.z === from.z); c = back.get(key(c.x, c.z)) ?? null) out.unshift(c);
            return out;
        },
        hunters: () => [opts.hunter],
    };
    let nearest = Infinity;
    const step = () => {
        tick++;
        for (let k = 0; k < 2 && route.length; k++) { const n = route.shift()!; if (!open(n.x, n.z)) { route = []; break; } pos.x = n.x; pos.z = n.z; }
        nearest = Math.min(nearest, Math.max(Math.abs(pos.x - opts.hunter.x), Math.abs(pos.z - opts.hunter.z)));
        for (const l of [...listeners]) l();
    };
    return { deps, step, pos, nearest: () => nearest, tick: () => tick };
}
async function walkField(f: ReturnType<typeof field>, to: PathTile) {
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const done = walkPath(f.deps, [{ ...to, tol: 0 }], { maxTicks: 120 }).then(r => result = r);
    for (let i = 0; i < 150 && !result; i++) { await Promise.resolve(); f.step(); await Promise.resolve(); }
    return done;
}

test('walkPath plans round a live hunter\'s square and keeps every click outside it', async () => {
    const hunter = { x: 3030, z: 3200, r: 4 };
    const f = field({ hunter });
    const r = await walkField(f, { x: 3055, z: 3200 });
    expect(r.ok).toBe(true);
    expect(f.pos).toEqual({ x: 3055, z: 3200 });
    expect(f.nearest()).toBeGreaterThan(hunter.r);
    // The same walk with no live hunters runs over the monster's tile.
    const blind = field({ hunter });
    delete blind.deps.hunters;
    expect((await walkField(blind, { x: 3055, z: 3200 })).ok).toBe(true);
    expect(blind.nearest()).toBe(0);
});

test('walkPath walks on when no path goes round a live hunter', async () => {
    const f = field({ hunter: { x: 3030, z: 3200, r: 4 }, road: true });
    const r = await walkField(f, { x: 3055, z: 3200 });
    expect(r.ok).toBe(true);
    expect(f.pos).toEqual({ x: 3055, z: 3200 });
});

test('walkPath re-plans round a hunter that comes into view during the walk', async () => {
    const hunter = { x: 3040, z: 3200, r: 4 };
    const f = field({ hunter });
    // Out of view (more than 15 tiles away) until the bot reaches x 3025.
    f.deps.hunters = () => (f.pos.x >= 3025 ? [hunter] : []);
    const r = await walkField(f, { x: 3058, z: 3200 });
    expect(r.ok).toBe(true);
    expect(f.pos).toEqual({ x: 3058, z: 3200 });
    expect(f.nearest()).toBeGreaterThan(2);
    expect(r.repaths).toBeGreaterThan(0);
});

test('walkPath holds at the edge of a hunter\'s square rather than take a long way round', async () => {
    // A road at z 3199-3201 with a loop 20 tiles north: round the monster is about 40 tiles longer than the road.
    const open = (x: number, z: number) => x >= 2990 && x <= 3060 && (z >= 3199 && z <= 3201 || z === 3221 || (x === 3010 || x === 3050) && z >= 3199 && z <= 3221);
    const hunter = { x: 3030, z: 3200, r: 4 };
    const f = field({ hunter, open });
    // The monster wanders off the road after 25 ticks, when the bot has stood at the edge of its square a while.
    const plan = f.deps.plan;
    let stationaryPlans = 0;
    f.deps.plan = (...args) => {
        if (f.tick() >= 18 && f.tick() < 25) stationaryPlans++;
        return plan(...args);
    };
    let maxZ = 0, near = Infinity;
    f.deps.hunters = () => {
        maxZ = Math.max(maxZ, f.pos.z);
        if (f.tick() >= 25) return [{ ...hunter, z: 3260 }];
        near = Math.min(near, Math.max(Math.abs(f.pos.x - hunter.x), Math.abs(f.pos.z - hunter.z)));
        return [hunter];
    };
    const r = await walkField(f, { x: 3055, z: 3200 });
    expect(r.ok).toBe(true);
    expect(f.pos).toEqual({ x: 3055, z: 3200 });
    expect(maxZ).toBeLessThanOrEqual(3201);
    expect(stationaryPlans).toBe(0);
    // While it stood on the road the bot stayed out of its square.
    expect(near).toBeGreaterThan(hunter.r);
    expect(r.still).toBeGreaterThan(0);
});

test('walkPath does not hold for a hunter on the only road when the account can pay for the walk', async () => {
    const open = (x: number, z: number) => x >= 2990 && x <= 3060 && z >= 3199 && z <= 3201;
    const walk = async (verdict: 'clear' | 'eat', damage: number) => {
        const f = field({ hunter: { x: 3030, z: 3200, r: 4 }, open });
        f.deps.danger = () => ({ verdict, start: false, summary: { zone: 'troll', damage, need: 30, needHeal: 0 } });
        const r = await walkField(f, { x: 3055, z: 3200 });
        expect(r.ok).toBe(true);
        return r.ticks;
    };
    const through = await walk('clear', 4);
    expect(through).toBeLessThan(35);
    // The Hitpoints do not hold the walk, or the hunter has no damage facts: the bot waits for it to wander off.
    expect(await walk('eat', 4)).toBeGreaterThanOrEqual(through + 25);
    expect(await walk('clear', 0)).toBeGreaterThanOrEqual(through + 25);
});

test('walkPath keeps clicks short beside a live hunter, so a client that leaves the straight line stays clear', async () => {
    // The bot walks north past a monster a little east of the road; a long click round it takes the client north first.
    const hunter = { x: 3004, z: 3215, r: 3 };
    const f = field({ hunter, axisFirst: true });
    const r = await walkField(f, { x: 3012, z: 3229 });
    expect(r.ok).toBe(true);
    expect(f.pos).toEqual({ x: 3012, z: 3229 });
    // r is huntrange 1 plus a margin of 2: the bot stays out of the huntrange.
    expect(f.nearest()).toBeGreaterThan(1);
});

test('walkPath steps no nearer to a hunter whose square already holds the bot', async () => {
    // The monster stands 2 tiles off the road beside the bot's start: inside its square from the first tick.
    const hunter = { x: 3002, z: 3202, r: 4 };
    const f = field({ hunter });
    const r = await walkField(f, { x: 3040, z: 3200 });
    expect(r.ok).toBe(true);
    expect(f.nearest()).toBeGreaterThanOrEqual(2);
});

test('walkPath falls back to the open plan when a hunter detour truncates short of the goal', async () => {
    const start = { x: 3095, z: 9830, level: 0 };
    const goal = { x: 3096, z: 9850, tol: 1 };
    let pos = { ...start };
    let tick = 0;
    const listeners = new Set<() => void>();
    const plan = (_lvl: number, from: { x: number; z: number }, to: { x: number; z: number }, avoid?: readonly { x: number; z: number }[]) => {
        if (avoid?.length) return [{ x: from.x, z: Math.min(from.z + 2, 9835) }];
        const pts: { x: number; z: number }[] = [];
        for (let z = from.z + 1; z <= to.z; z++) pts.push({ x: to.x, z });
        return pts;
    };
    const done = walkPath({
        pos: () => pos,
        onTick: fn => { listeners.add(fn); return () => listeners.delete(fn); },
        plan: plan as any,
        locs: () => [],
        walk: async (x, z) => { pos = { x, z, level: 0 }; return { success: true }; },
        interactLoc: async () => ({ success: false }),
        hunters: () => [{ x: 3096, z: 9838, r: 2 }],
    }, [goal], { maxTicks: 100 });
    for (let i = 0; i < 110 && tick < 110; i++) { tick++; await Promise.resolve(); for (const l of listeners) l(); await Promise.resolve(); }
    const res = await done;
    expect(res.ok).toBe(true);
    expect(pos.z).toBeGreaterThanOrEqual(9849);
});

test('walkPath aborts early when oscillating in a tight box without progress', async () => {
    const start = { x: 2679, z: 3437, level: 0 };
    const goal = { x: 2673, z: 3434, tol: 0 };
    let pos = { ...start };
    const listeners = new Set<() => void>();
    let stepCount = 0;
    const done = walkPath({
        pos: () => pos,
        onTick: fn => { listeners.add(fn); return () => listeners.delete(fn); },
        plan: () => [{ x: 2678, z: 3437 }, { x: 2680, z: 3438 }],
        locs: () => [],
        walk: async () => {
            stepCount++;
            // Move side-to-side after every stall so rejectedWalks stays 0 while repaths accumulate without progress.
            if (stepCount % 3 === 0) pos = { x: pos.x === 2679 ? 2680 : 2679, z: 3437, level: 0 };
            return { success: true };
        },
        interactLoc: async () => ({ success: false }),
    }, [goal], { maxTicks: 600 });
    for (let i = 0; i < 200; i++) { await Promise.resolve(); for (const l of listeners) l(); await Promise.resolve(); }
    const res = await done;
    expect(res.ok).toBe(false);
    expect(res.detail).toMatch(/walk oscillating/);
    expect(res.ticks).toBeLessThan(200);
});

test('walkPath uses planAsync and dangerAsync for initial plans and off-path replans without invoking sync plan', async () => {
    const w = road({ stallAt: 3020 });
    let syncPlans = 0, asyncPlans = 0, asyncDangers = 0;
    w.deps.plan = () => { syncPlans++; return []; };
    w.deps.planAsync = async (_l, _f, to) => { asyncPlans++; await Bun.sleep(1); return [{ x: to.x, z: to.z }]; };
    w.deps.dangerAsync = async () => { asyncDangers++; return { verdict: 'clear', start: false, summary: { zone: '-', damage: 0, need: 0, needHeal: 0 } }; };
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const p = walkPath(w.deps, [{ x: 3060, z: 3200, tol: 1 }]).then(r => { result = r; return r; });
    for (let i = 0; i < 120 && !result; i++) {
        await Bun.sleep(2);
        w.step();
    }
    const r = await p;
    expect(r.ok).toBe(true);
    expect(syncPlans).toBe(0);
    expect(asyncPlans).toBeGreaterThanOrEqual(1);
    expect(asyncDangers).toBe(1);
});

test('async off-path replan opens a shut door ahead and refreshes position/level on resolve', async () => {
    // Part 1: off-path async replan lands in front of a shut door; must open it instead of clicking past it.
    let pos = { x: 3000, z: 3200, level: 0 }, doorShut = true;
    const listeners = new Set<() => void>(), inputs: string[] = [];
    const door: PathLoc = { id: 1530, x: 3010, z: 3210, name: 'Door', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
    let plans = 0;
    const deps: PathDeps = {
        pos: () => ({ ...pos }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        locs: () => doorShut ? [door] : [],
        walk: (x, z) => { inputs.push(`walk ${x},${z}`); if (!doorShut || x < 3010) pos = { ...pos, x, z }; },
        interactLoc: l => { inputs.push(`open ${l.x},${l.z}`); doorShut = false; },
        plan: () => [],
        planAsync: async (_l, _f, to) => {
            plans++;
            await Bun.sleep(2);
            return plans === 1 ? [{ x: 3020, z: 3200 }] : [{ x: 3010, z: 3210 }, to];
        },
    };
    let res1: Awaited<ReturnType<typeof walkPath>> | undefined;
    const done1 = walkPath(deps, [{ x: 3020, z: 3210, tol: 1 }], { maxTicks: 20 }).then(r => res1 = r);
    await Bun.sleep(10); // initial async plan finishes and clicks walk 3020,3200
    // Push player off-path to z=3210 (n.d = 10 > 3), triggering async replan with shut door at 3010,3210 ahead.
    pos = { x: 3005, z: 3210, level: 0 };
    for (let i = 0; i < 15 && !res1; i++) {
        for (const cb of [...listeners]) cb();
        await Bun.sleep(5);
    }
    const r1 = await done1;
    expect(r1.ok).toBe(true);
    expect(r1.doors).toBe(1);
    const openIdx = inputs.indexOf('open 3010,3210');
    const pastDoorWalk = inputs.findIndex(s => s.startsWith('walk 3020,3210'));
    expect(openIdx).toBeGreaterThanOrEqual(0);
    expect(pastDoorWalk).toBeGreaterThan(openIdx);

    // Part 2: level changes while async replan is in flight -> finishes cleanly with 'left level 0' and no click.
    let pos2 = { x: 3000, z: 3200, level: 0 };
    const l2 = new Set<() => void>(), clicks2: string[] = [];
    let releaseReplan!: () => void;
    let p2Count = 0;
    const deps2: PathDeps = {
        pos: () => ({ ...pos2 }),
        onTick: cb => { l2.add(cb); return () => l2.delete(cb); },
        locs: () => [],
        walk: (x, z) => { clicks2.push(`${x},${z}`); },
        interactLoc: () => {},
        plan: () => [],
        planAsync: async (_l, _f, to) => {
            if (++p2Count === 1) return [to];
            await new Promise<void>(r => { releaseReplan = r; });
            return [to];
        },
    };
    const done2 = walkPath(deps2, [{ x: 3020, z: 3200, tol: 1 }], { maxTicks: 20 });
    await Bun.sleep(5);
    pos2 = { x: 3000, z: 3210, level: 0 }; // off-path triggers replan #2
    for (const cb of [...l2]) cb();
    await Bun.sleep(5);
    const beforeReleaseClicks = clicks2.length;
    pos2 = { x: 3000, z: 3210, level: 1 }; // player changed level while replan in flight
    releaseReplan();
    const r2 = await done2;
    expect(r2.ok).toBe(false);
    expect(r2.detail).toBe('left level 0');
    expect(clicks2.length).toBe(beforeReleaseClicks);
});

test('repeated client walk rejection shrinks click span below half lookahead to clear corner rejections', async () => {
    let pos = { x: 3000, z: 3200, level: 0 };
    const listeners = new Set<() => void>();
    const targets: number[] = [];
    const deps: PathDeps = {
        pos: () => ({ ...pos }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        locs: () => [],
        interactLoc: () => {},
        plan: (_l, _f, to) => [to],
        walk: (x, z) => {
            targets.push(x - pos.x);
            // Reject clicks further than 6 tiles ahead (simulating a cliff/corner client BFS rejection); accept closer tiles.
            if (x - pos.x > 6) {
                return { success: false, phase: 'validation', reason: 'client_rejected', message: 'Failed to walk' };
            }
            pos = { x, z, level: 0 };
            return { success: true };
        },
    };
    let result: Awaited<ReturnType<typeof walkPath>> | undefined;
    const done = walkPath(deps, [{ x: 3020, z: 3200, tol: 1 }], { maxTicks: 30 }).then(r => result = r);
    for (let i = 0; i < 40 && !result; i++) {
        await Promise.resolve();
        for (const cb of [...listeners]) cb();
        await Promise.resolve();
    }
    const r = await done;
    expect(r.ok).toBe(true);
    // First click 20 -> rejected, second click 11 -> rejected, third click 6 -> accepted.
    expect(targets.slice(0, 3)).toEqual([20, 11, 6]);
});

import { harmlessHunter } from '../src/danger';
import { sessionWalker } from '../src/walk';
// The bench account of extra:walk-draynor-alkharid: combat 3, 10 Hitpoints, Defence 1, no food.
const benchAccount = (hp: number) => ({ combat: 3, hp, maxHp: 10, defence: 1, foodHeal: 0, runTiles: 0 });

test('multi-combat throwers only lose the dodge square under active missile protection', () => {
    for (const [id, x, z] of [[1101, 2854, 3600], [1130, 2902, 3696]] as const) {
        expect(harmlessHunter(benchAccount(10), id, 0, x, z)).toBe(false);
        expect(harmlessHunter({ ...benchAccount(10), protectedMelee: true }, id, 0, x, z)).toBe(false);
        expect(harmlessHunter({ ...benchAccount(10), protectedRanged: true }, id, 0, x, z)).toBe(true);
        expect(harmlessHunter({ ...benchAccount(10), protectedRanged: true }, 999_999, 0, x, z)).toBe(false);
    }
});

test('a live hunter that cannot hurt the account gets no square; a dark wizard and a hurt account keep it', async () => {
    expect(harmlessHunter(benchAccount(10), 59, 0, 3249, 3227)).toBe(true);    // Giant spider, max hit 1
    expect(harmlessHunter(benchAccount(10), 174, 0, 3087, 3238)).toBe(false);  // Dark wizard, max hit 4
    expect(harmlessHunter(benchAccount(10), 107, 0, 2858, 3186)).toBe(false);  // Scorpion, max hit 2, huntrange 2
    expect(harmlessHunter(benchAccount(3), 59, 0, 3249, 3227)).toBe(false);    // the same spider, 3 Hitpoints left
    expect(harmlessHunter(benchAccount(10), 999_999, 0, 3249, 3227)).toBe(false); // no damage facts: keep the square

    let hp = 10;
    const state = () => ({
        tick: 1,
        player: { worldX: 3240, worldZ: 3226, level: 0, combatLevel: 3, runEnergy: 100 },
        skills: [{ name: 'Hitpoints', level: hp, baseLevel: 10 }],
        inventory: [], equipment: [], nearbyLocs: [],
        nearbyNpcs: [
            { id: 59, name: 'Giant spider', x: 3249, z: 3227, tileX: 3249, tileZ: 3227 },
            { id: 174, name: 'Dark wizard', x: 3236, z: 3236, tileX: 3236, tileZ: 3236 },
        ],
    });
    const deps = await sessionWalker({ sdk: { getState: state }, onTick: () => () => {}, direct: async () => ({}) }, { noFareFloat: true });
    expect(deps.hunters!().map(h => h.x)).toEqual([3236]);
    hp = 3;
    expect(deps.hunters!().map(h => h.x)).toEqual([3249, 3236]);
});

test('walkPath walks straight past a harmless live hunter and dodges it once the account is hurt', async () => {
    const spider = { x: 3030, z: 3200, r: 3 };
    for (const hp of [10, 3]) {
        const f = field({ hunter: spider });
        f.deps.hunters = () => (harmlessHunter(benchAccount(hp), 59, 0, 3249, 3227) ? [] : [spider]);
        const r = await walkField(f, { x: 3055, z: 3200 });
        expect(r.ok).toBe(true);
        expect(f.pos).toEqual({ x: 3055, z: 3200 });
        if (hp === 10) { expect(f.nearest()).toBe(0); expect(r.repaths).toBe(0); }
        else expect(f.nearest()).toBeGreaterThan(spider.r);
    }
});

// shilo-village (route chain 50247987017, seeds 8 and 9): an Undead One stood on 2892,9480, beside the walk's goal
// 2892,9481 (the tomb door). The walk held at the edge of its square for HOLD (30) ticks, then walked in anyway.
test('walkPath does not hold for a hunter whose square holds the walk\'s own goal', async () => {
    const hunter = { x: 3040, z: 3200, r: 2 };
    const f = field({ hunter, road: true });
    const r = await walkField(f, { x: 3041, z: 3200 });
    expect(r.ok).toBe(true);
    expect(f.pos).toEqual({ x: 3041, z: 3200 });
    // 41 tiles at 2 tiles a tick, with no 30-tick hold at the square's edge.
    expect(r.ticks).toBeLessThan(30);
});

// witchs-house (route chain 50247987017, every seed): the walk's open of the front door (2861) went out one tick after
// the back door (2862), the client sent it with no route and the server answered "I can't reach that!". The walk
// waited 6 ticks for no effect before it opened again.
test('a door open answered "I can\'t reach that!" goes out again 2 ticks later, not after the 6-tick no-effect wait', async () => {
    const w = road({ doorX: 3010, openDelay: 1 });
    const msgs: { text: string; tick: number; observationId?: number }[] = [];
    const open = w.deps.interactLoc;
    const opens: number[] = [];
    w.deps.messages = () => msgs;
    w.deps.interactLoc = (l, op) => {
        opens.push(w.tick());
        if (opens.length === 1) { msgs.push({ text: "I can't reach that!", tick: w.tick() + 1, observationId: 7 }); return; }
        return open(l, op);
    };
    const r = await run(w, 3060);
    expect(r.ok).toBe(true);
    expect(opens.length).toBe(2);
    expect(opens[1]! - opens[0]!).toBe(2);
});

// Route chain 50275719974 seed 7, monkey-madness t14124-14130: a plan that ends short of the goal (at a spider's
// square) brings the bot to its last tile. On the first still tick the click went to that tile, which moved nothing;
// on the second the walk planned again.
test('a walk to the tile the bot stands still on is not sent while the player is idle', async () => {
    const result = async (idle: boolean | undefined) => {
        const w = road();
        let plans = 0;
        w.deps.plan = (_l, _f, to) => (plans++ === 0 ? [{ x: 3010, z: 3200 }] : [{ x: to.x, z: to.z }]);
        if (idle !== undefined) w.deps.idle = () => idle;
        const own: number[] = [];
        const walk = w.deps.walk;
        w.deps.walk = (x, z) => { if (x === w.at()) own.push(w.tick()); return walk(x, z); };
        const r = await run(w, 3030);
        return { ok: r.ok, ticks: r.ticks, own, plans };
    };
    const sent = await result(undefined);
    expect(sent.ok).toBe(true);
    expect(sent.own.length).toBe(1);
    expect((await result(false)).own.length).toBe(1);
    const skipped = await result(true);
    expect(skipped.ok).toBe(true);
    expect(skipped.own).toEqual([]);
    expect(skipped.ticks).toBe(sent.ticks);
    expect(skipped.plans).toBe(sent.plans);
});

// OpLocHandler can reject the open while accepting its accompanying move.
test('a visible door 53 tiles from the scene origin opens once on rebuild without losing a step', async () => {
    for (const axis of ['x', 'z'] as const) for (const sign of [-1, 1]) for (const distance of [52, 53]) {
        const w = road({ doorX: 3040 + distance });
        // Mirror the road within its zones, so the negative directions exercise a non-aligned origin.
        const reflect = (n: number) => sign > 0 ? n : 6007 - n;
        const tile = (n: number) => axis === 'x' ? { x: reflect(n), z: 3200 } : { x: 3200, z: reflect(n) };
        const attempts: number[] = [];
        const deps: PathDeps = {
            ...w.deps,
            pos: () => ({ ...tile(w.at()), level: 0 }),
            locs: () => w.deps.locs().map(loc => ({ ...loc, ...tile(loc.x) })),
            walk: (x, z) => w.deps.walk(reflect(axis === 'x' ? x : z), 3200),
            interactLoc: (loc, op) => {
                attempts.push(w.at());
                return w.deps.interactLoc({ ...loc, x: reflect(loc[axis]), z: 3200 }, op);
            },
            buildArea: () => {
                // BuildArea.rebuildNormal reloads on entering the fifth zone from the centre.
                const origin = tile(3000 + Math.floor((w.at() - 3000) / 40) * 40);
                return { mapBuildBaseX: ((origin.x >> 3) - 6) * 8, mapBuildBaseZ: ((origin.z >> 3) - 6) * 8 };
            },
        };
        const pending = walkPath(deps, [{ ...tile(3110), tol: 1 }]);
        for (let i = 0; i < 80; i++) w.step();
        const result = await pending;
        expect(result.ok).toBe(true);
        expect(result.doors).toBe(1);
        expect(result.ticks).toBeLessThanOrEqual(58);
        expect(attempts).toHaveLength(1);
        if (distance === 53) expect(attempts[0]).toBe(3080);
        else expect(attempts[0]).toBeLessThan(3080);
    }
});

test('a door open that the server refused (map flag unset short of the door) goes out again at once', async () => {
    const walk = async (refuse: boolean) => {
        const w = road({ doorX: 3030, openDelay: 1 });
        const open = w.deps.interactLoc;
        const opens: { tick: number; at: number }[] = [];
        let unsetAt = -1;
        w.deps.mapFlagUnsets = () => (unsetAt >= 0 && w.tick() > unsetAt ? 1 : 0);
        w.deps.interactLoc = (l, op) => {
            opens.push({ tick: w.tick(), at: w.at() });
            if (refuse && opens.length === 1) { unsetAt = w.tick(); return w.deps.walk(l.x - 1, l.z); }
            return open(l, op);
        };
        const r = await run(w, 3060);
        return { r, opens };
    };
    const plain = await walk(false);
    expect(plain.r.ok).toBe(true);
    expect(plain.opens.length).toBe(1);
    const refused = await walk(true);
    expect(refused.r.ok).toBe(true);
    expect(refused.opens.length).toBe(2);
    expect(refused.opens[1]!.tick - refused.opens[0]!.tick).toBe(1);
    expect(refused.opens[1]!.at).toBeLessThan(3029);
    expect(refused.r.ticks).toBe(plain.r.ticks);
});

test('a refused open waits for the first free tick and retries at most twice on repeated flag clears', async () => {
    const w = road({ doorX: 3030, openDelay: 1 });
    const open = w.deps.interactLoc;
    const attempts: number[] = [];
    w.deps.mapFlagUnsets = () => attempts.length;
    w.deps.playerDelayed = () => attempts.length > 0 && w.tick() < attempts[0]! + 3;
    w.deps.interactLoc = (loc, op) => {
        attempts.push(w.tick());
        if (attempts.length < 3) return w.deps.walk(loc.x - 1, loc.z);
        return open(loc, op);
    };
    expect((await run(w, 3060)).ok).toBe(true);
    expect(attempts.map(t => t - attempts[0]!)).toEqual([0, 3, 4]);
});

test('a map flag unset beside the door is a walk end, not a refused open', async () => {
    const w = road({ doorX: 3030, openDelay: 3 });
    const opens: number[] = [];
    const open = w.deps.interactLoc;
    w.deps.interactLoc = (l, op) => { opens.push(w.tick()); return open(l, op); };
    // The flag unsets on each tick that the bot stands beside the shut door.
    let unsets = 0;
    w.deps.mapFlagUnsets = () => (w.at() === 3029 ? ++unsets : unsets);
    const r = await run(w, 3060);
    expect(r.ok).toBe(true);
    expect(opens.length).toBe(1);
});

test('doorOutsideSafeOpLocBounds guards mid-build-area scene-edge doors when origin is unknown (OpLocHandler +/-52)', async () => {
    // Exact origin known: inclusive 52 tiles.
    expect(doorOutsideSafeOpLocBounds({ x: 3052, z: 3200 }, { x: 3000, z: 3200 }, 2952, 3152)).toBe(false);
    expect(doorOutsideSafeOpLocBounds({ x: 3053, z: 3200 }, { x: 3000, z: 3200 }, 2952, 3152)).toBe(true);
    // Mid-build-area (origin unknown): originX in [baseX+48, baseX+55] => guaranteed safe in [baseX+3, baseX+100].
    // Taverley Dungeon cauldrondoor (2889,9830) with baseX=2888 (originX up to 2943 => absLeftX=2891):
    expect(doorOutsideSafeOpLocBounds({ x: 2889, z: 9830 }, undefined, 2888, 9792)).toBe(true);
    expect(doorOutsideSafeOpLocBounds({ x: 2890, z: 9830 }, undefined, 2888, 9792)).toBe(true);
    expect(doorOutsideSafeOpLocBounds({ x: 2891, z: 9830 }, undefined, 2888, 9792)).toBe(false);
    expect(doorOutsideSafeOpLocBounds({ x: 2988, z: 9830 }, undefined, 2888, 9792)).toBe(false);
    expect(doorOutsideSafeOpLocBounds({ x: 2989, z: 9830 }, undefined, 2888, 9792)).toBe(true);
    expect(doorOutsideSafeOpLocBounds({ x: 2889, z: 9830 }, undefined, 2864, 9792)).toBe(false);

    // End-to-end walkPath: starts mid-build-area (player at x=3000, build base from earlier origin 2968 => baseX=2920),
    // door at x=3021 (baseX+101, in the 3-tile east danger margin) waits for rebuild before sending OpLoc.
    const w = road({ doorX: 3021 });
    const attempts: number[] = [];
    const deps: PathDeps = {
        ...w.deps,
        interactLoc: (loc, op) => {
            attempts.push(w.at());
            return w.deps.interactLoc(loc, op);
        },
        buildArea: () => {
            // Rebuilds once player reaches x >= 3008 (shifting baseX from 2920 to 2960, making x=3021 safe).
            const baseX = w.at() >= 3008 ? 2960 : 2920;
            return { mapBuildBaseX: baseX, mapBuildBaseZ: 3152 };
        },
    };
    const pending = walkPath(deps, [{ x: 3040, z: 3200, tol: 1 }]);
    for (let i = 0; i < 60; i++) w.step();
    const res = await pending;
    expect(res.ok).toBe(true);
    expect(res.doors).toBe(1);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toBeGreaterThanOrEqual(3008);
});

// Tree npc of Mort Myre (blockwalk=all) at 3607,3497: a walk from the Ectofuntus stood beside it for 600 ticks, because each
// new plan went through its tile.
test('a walk that stands still beside a monster that blocks its tile plans round it', async () => {
    let at = { x: 3000, z: 3200 }, click = at;
    const listeners = new Set<() => void>(), tree = { x: 3010, z: 3200 }, avoided: number[] = [];
    const deps: PathDeps = {
        pos: () => ({ ...at, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: (x, z) => { click = { x, z }; },
        interactLoc: () => {},
        locs: () => [],
        blockers: () => [tree],
        plan: (_l, from, to, avoid) => {
            avoided.push(avoid?.length ?? 0);
            return avoid?.some(t => t.x === tree.x && t.z === tree.z) && from.x < tree.x
                ? [{ x: from.x, z: 3201 }, { x: tree.x + 1, z: 3201 }, { x: tree.x + 2, z: 3200 }, to] : [{ x: to.x, z: to.z }];
        },
    };
    const walk = walkPath(deps, [{ x: 3030, z: 3200, tol: 1 }]);
    let r: Awaited<typeof walk> | null = null;
    for (let i = 0; i < 80 && !r; i++) {
        r = await Promise.race([walk, Promise.resolve(null)]);
        // As the client: straight along the road before it leaves it, and no diagonal step past the tree.
        for (let k = 0; k < 2; k++) {
            const dx = Math.sign(click.x - at.x), dz = Math.abs(click.x - at.x) > Math.abs(click.z - at.z) ? 0 : Math.sign(click.z - at.z);
            const shut = (x: number, z: number) => x === tree.x && z === tree.z;
            if (!shut(at.x + dx, at.z + dz) && !(dx && dz && (shut(at.x + dx, at.z) || shut(at.x, at.z + dz)))) at = { x: at.x + dx, z: at.z + dz };
        }
        for (const l of [...listeners]) l();
    }
    expect(r?.ok).toBe(true);
    // The first plan does not know the tree: a walk that does not stand still keeps its path.
    expect(avoided[0]).toBe(0);
});

test('a monster that shuts the only way leaves the walk on its planned path', async () => {
    let at = { x: 3000, z: 3200 }, tick = 0;
    const listeners = new Set<() => void>(), tree = { x: 3010, z: 3200 }, clicks: { x: number; z: number }[] = [];
    const deps: PathDeps = {
        pos: () => ({ ...at, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: (x, z) => { clicks.push({ x, z }); },
        interactLoc: () => {},
        locs: () => [],
        // The monster walks on after a while.
        blockers: () => tick < 40 ? [tree] : [],
        // The road goes round a wall at 3013-3025,3200, which the straight line to the goal crosses.
        plan: (_l, _from, to, avoid) => avoid?.length ? [] : [{ x: 3012, z: 3200 }, { x: 3012, z: 3208 }, { x: 3026, z: 3208 }, { x: 3026, z: 3200 }, to],
    };
    const walk = walkPath(deps, [{ x: 3030, z: 3200, tol: 1 }], { maxTicks: 60 });
    let r: Awaited<typeof walk> | null = null;
    for (let i = 0; i < 70 && !r; i++) {
        r = await Promise.race([walk, Promise.resolve(null)]);
        const c = clicks.at(-1);
        tick++;
        if (c && at.x < 3009) at = { x: at.x + 1, z: at.z };
        for (const l of [...listeners]) l();
    }
    // Also after the walk stood still, no click is on the wall.
    expect(clicks.length).toBeGreaterThan(2);
    expect(clicks.filter(c => c.z === 3200 && c.x > 3012 && c.x < 3026)).toEqual([]);
});

test('a walk that gains no tile ends long before its budget, and a stun does not count', async () => {
    const stand = async (delayedUntil: number) => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const deps: PathDeps = {
            pos: () => ({ x: 3000, z: 3200, level: 0 }), tick: () => tick,
            onTick: cb => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            walk: () => true, interactLoc: () => true, locs: () => [], playerDelayed: () => tick < delayedUntil,
            plan: (_l, _from, to) => [{ x: to.x, z: to.z }],
        };
        const walk = walkPath(deps, [{ x: 3030, z: 3200, tol: 1 }], { maxTicks: 600 });
        let r: Awaited<typeof walk> | null = null;
        for (let i = 0; i < 700 && !r; i++) { r = await Promise.race([walk, Promise.resolve(null)]); tick++; for (const l of [...listeners]) l(); }
        return r!;
    };
    const plain = await stand(0), stunned = await stand(20);
    expect(plain).toMatchObject({ ok: false, detail: 'no step for 30 ticks at 3000,3200' });
    expect(plain.ticks).toBeLessThan(40);
    expect(stunned.ticks - plain.ticks).toBeGreaterThanOrEqual(18);
});
