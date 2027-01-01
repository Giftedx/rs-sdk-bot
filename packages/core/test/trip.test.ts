import { expect, test } from 'bun:test';
import { bankStopSlotsNeeded, itemsFor, knownBanksFor, planTrip, planTripOutcome, settledTake, takeItems } from '../src/trip';
import { bankLeftThisTick, leaveBank } from '../src/bank-trip';
import { createWorld, type PathLength, type World } from '../src/world';
import { loadTravel, staffCovers, travelAllowed, type Travel } from '../src/travel';

const boat: Travel = { id: 'b', kind: 'boat', name: 'A to B', from: { x: 0, z: 0, level: 0 }, to: { x: 1000, z: 0, level: 0 }, coins: 30, needs: [], runes: [], run: { how: 'npc', npc: 'Captain', op: 1, options: [], deck: true }, cost: 40 };
const pathLength: PathLength = (a, b, _bl, tol) => { const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)); return d <= 50 ? Math.max(0, d - tol) : null; };
const world = createWorld({ transports: [], doors: [], travel: [boat], pathLength });
const from = { x: 10, z: 0, level: 0 }, to = { x: 1010, z: 0, level: 0 }, bank = { x: 20, z: 5, level: 0 };
const poor = { skills: {}, varps: {}, items: [], coins: 0 };

test('an account with coins only in the bank stops at the bank, then sails', () => {
    const p = planTrip(world, from, to, poor, { coins: 5000 }, [bank])!;
    expect(p.bank?.at).toEqual(bank);
    // The standing fare float (trip.ts FARE_FLOAT): the bank holds FARE_FLOAT_AFFORD or more. The 30-coin fare twice
    // is the floor for a poorer bank.
    expect(p.bank?.coins).toBe(300);
    expect(planTrip(world, from, to, poor, { coins: 100 }, [bank])!.bank?.coins).toBe(60);
    expect(p.bank?.then.map(l => l.kind)).toEqual(['walk', 'travel', 'walk']);
});

test('no bank coins and no fare held gives no trip', () => {
    expect(planTrip(world, from, to, poor, { coins: 0 }, [bank])).toBeNull();
    expect(planTrip(world, from, to, poor, undefined, [bank])).toBeNull();
});

test('an account holding fares goes direct', () => {
    const p = planTrip(world, from, to, { ...poor, coins: 500 }, { coins: 5000 }, [bank])!;
    expect(p.bank).toBeUndefined();
    expect(p.legs.map(l => l.kind)).toEqual(['walk', 'travel', 'walk']);
});

test('a teleport leaves from the route start when the account holds its runes', () => {
    const spell: Travel = { id: 's', kind: 'spell', name: 'Far teleport', from: null, to: { x: 2000, z: 0, level: 0 }, coins: 0, needs: [{ skill: 'magic', level: 25 }],
        runes: [{ item: 'lawrune', count: 1 }], run: { how: 'spell', component: 'magic:far' }, cost: 5 };
    const w = createWorld({ transports: [], doors: [], travel: [spell], pathLength });
    const goal = { x: 2010, z: 0, level: 0 };
    expect(w.route(from, goal, { ...poor, skills: { magic: 25 }, counts: {} }).ok).toBe(false);
    expect(w.route(from, goal, { ...poor, skills: { magic: 24 }, counts: { lawrune: 1 } }).ok).toBe(false);
    const r = w.route(from, goal, { ...poor, skills: { magic: 25 }, counts: { lawrune: 1 } });
    expect(r.ok && r.legs.map(l => l.kind)).toEqual(['travel', 'walk']);
});

test('a bank stop takes no rune that the worn staff gives', () => {
    loadTravel('');
    const spell: Travel = { id: 'f', kind: 'spell', name: 'Fire teleport', from: null, to: { x: 2000, z: 0, level: 0 }, coins: 0, needs: [],
        runes: [{ item: 'lawrune', count: 1 }, { item: 'firerune', count: 1 }], run: { how: 'spell', component: 'magic:fire' }, cost: 5 };
    const legs = [{ kind: 'travel', travel: spell }] as any;
    expect(staffCovers('firerune', ['staff_of_fire'])).toBe(true);
    expect(staffCovers('firerune', undefined)).toBe(false);
    // The route check needs no fire rune held under the staff, so the bank stop must not take one.
    const worn = { ...poor, worn: ['staff_of_fire'], counts: { lawrune: 1 } };
    expect(travelAllowed(spell, worn)).toBe(true);
    expect(itemsFor(legs, {}, ['staff_of_fire'])).toEqual({ lawrune: 1 });
    expect(itemsFor(legs, {})).toEqual({ lawrune: 1, firerune: 1 });
});

// A world whose direct route costs 400 and whose route from the bank costs 50 only with a law rune.
function countingWorld() {
    const calls: string[] = [];
    const law = (a: { counts?: Record<string, number> }) => a.counts?.lawrune ?? 0;
    const w = {
        route: (a: { x: number }, b: { x: number }, acct: { counts?: Record<string, number> }, opts?: { maxCost?: number }) => {
            calls.push(`${a.x}>${b.x}`);
            const cost = a.x === from.x && b.x === to.x ? 400 : b.x === bank.x ? 5 : law(acct) > 0 ? 50 : 400;
            // As the search: a cap is exclusive.
            return cost < (opts?.maxCost ?? Infinity) ? { ok: true as const, legs: [], cost } : { ok: false as const, reason: 'no_route' as const };
        },
        blockedDoors: () => [],
        routeGain: (a: { counts?: Record<string, number> }, b: { counts?: Record<string, number> }) => law(a) === 0 && law(b) > 0,
    };
    return { w, calls };
}

test('a bank that opens no travel or door and adds no fare coins is not searched', () => {
    const { w, calls } = countingWorld();
    const p = planTrip(w as any, from, to, { ...poor, coins: 5000 }, { coins: 9000, items: { bronzeaxe: 1, airrune: 500 } }, [bank])!;
    expect(p.cost).toBe(400);
    expect(p.bank).toBeUndefined();
    expect(calls).toEqual([`${from.x}>${to.x}`]);
});

test('a bank that opens a travel is still searched, and its stop wins when cheaper', () => {
    const { w, calls } = countingWorld();
    const p = planTrip(w as any, from, to, { ...poor, coins: 5000 }, { coins: 9000, items: { lawrune: 3 } }, [bank])!;
    // The direct search capped at the good-enough cost, the bank stop (there, then on), then the direct search capped
    // at the bank route's cost, which finds nothing cheaper.
    expect(calls).toEqual([`${from.x}>${to.x}`, `${from.x}>${bank.x}`, `${bank.x}>${to.x}`, `${from.x}>${to.x}`]);
    expect(p.bank?.at).toEqual(bank);
    expect(p.cost).toBe(5 + 10 + 50);
});

test('a fourth known bank is considered when the nearest three cannot reach a funded route',()=>{
    const candidates=[11,12,13,14,15].map(x=>({x,z:0,level:0})),calls:number[]=[];
    const w={route:(a:typeof from,b:typeof to)=>{if(b.x===to.x)return a.x===14?{ok:true,cost:20,legs:[]}:{ok:false};calls.push(b.x);return b.x===14?{ok:true,cost:5,legs:[]}:{ok:false};}};
    const p=planTrip(w as any,from,to,poor,{coins:100},candidates);
    expect(p?.bank?.at).toEqual(candidates[3]);
    expect(calls).toEqual([11,12,13,14,15]);
});

test('a successful nearest bank keeps the search in its initial bank group',()=>{
    const candidates=[11,12,13,14].map(x=>({x,z:0,level:0})),calls:number[]=[];
    const w={route:(a:typeof from,b:typeof to)=>{if(b.x===to.x)return a.x===from.x?{ok:false}:{ok:true,cost:20,legs:[]};calls.push(b.x);return {ok:true,cost:5,legs:[]};}};
    expect(planTrip(w as any,from,to,poor,{coins:100},candidates)?.bank).toBeDefined();
    expect(calls).toEqual([11,12,13]);
});

test('no direct route and no gain from the bank stock: no bank is searched',()=>{
    const calls:number[]=[];
    const w={route:(_a:typeof from,b:typeof to)=>{calls.push(b.x);return {ok:false};},routeGain:()=>false};
    expect(planTrip(w as any,from,to,poor,{coins:0,items:{bronzeaxe:1}},[bank])).toBeNull();
    expect(calls).toEqual([to.x]);
    // With a gain the banks are still searched.
    const g={...w,routeGain:()=>true};calls.length=0;
    expect(planTrip(g as any,from,to,poor,{coins:0,items:{bronzeaxe:1}},[bank])).toBeNull();
    // The capped direct search, the first bank, then the direct search with no cap (the bank found no route).
    expect(calls).toEqual([to.x,bank.x,to.x]);
});

test('a Watchtower trip with banks only on other planes uses one constrained carried route', () => {
    const tower = { x: 2934, z: 4714, level: 2 };
    const yanille = { x: 2612, z: 3093, level: 0 };
    const stock = { coins: 5000, items: { lawrune: 2 } };
    for (const goal of [yanille, { ...yanille, level: 2 }]) {
        for (const status of ['ok', 'no_route', 'budget'] as const) {
            const opts = { deadline: performance.now() + 1000, maxCost: status === 'no_route' ? 40 : 120 };
            let calls = 0;
            const w: World = {
                blockedDoors: () => [],
                lowerBounds: () => { throw Error('no banks to rank'); },
                route: (a, b, actor, limits) => {
                    calls++;
                    expect([a, b, actor, limits]).toEqual([tower, goal, poor, opts]);
                    return status === 'ok' ? { ok: true, cost: 82, legs: [] } : { ok: false, reason: status };
                },
            };
            const outcome = planTripOutcome(w, tower, goal, poor, stock, [yanille, { ...bank, level: 1 }], 3, opts);
            expect(outcome).toEqual(status === 'ok' ? { plan: { cost: 82, legs: [] } } : { plan: null, reason: status });
            expect(calls).toBe(1);
        }
    }
});

test('bank fallback tries at most eight same-plane banks',()=>{
    const candidates=[...Array.from({length:10},(_,i)=>({x:11+i,z:0,level:0})),{x:10,z:0,level:1}],calls:number[]=[];
    const w={route:(_a:typeof from,b:typeof to)=>{if(b.x!==to.x)calls.push(b.x);return {ok:false};}};
    expect(planTrip(w as any,from,to,poor,{coins:100},candidates)).toBeNull();
    expect(calls).toEqual([11,12,13,14,15,16,17,18]);
});

test('both legs of the first bank probe share a deadline that leaves room for the direct route', () => {
    const start = performance.now(), deadline = start + 60_000;
    const calls: number[] = [];
    const w = { route(a: typeof from, b: typeof to, _acct: unknown, opts?: { deadline?: number; maxCost?: number }) {
        if (a === from && b === to && opts?.maxCost !== undefined) return { ok: false, reason: 'no_route' };
        calls.push(opts!.deadline!);
        if (b === bank) return { ok: true, cost: 5, legs: [] };
        if (a === bank) return { ok: false, reason: 'budget' };
        return { ok: true, cost: 404, legs: [] };
    } };
    const outcome = planTripOutcome(w as unknown as World, from, to, poor, { coins: 100 }, [bank], 1, { deadline });
    expect(outcome).toEqual({ plan: { cost: 404, legs: [] }, truncated: true });
    expect(calls[0]).toBeGreaterThan(start);
    expect(calls[0]).toBeLessThan(deadline);
    // After the direct route, a retry may use all remaining time under its cost cap.
    expect(calls).toEqual([calls[0]!, calls[0]!, deadline, deadline, deadline]);
});

test('an exhausted route deadline prevents another bank fallback search',()=>{
    const candidates=[11,12,13,14].map(x=>({x,z:0,level:0})),calls:number[]=[],options={deadline:performance.now()+60_000};
    const w={route:(_a:typeof from,b:typeof to)=>{if(b.x!==to.x){calls.push(b.x);if(b.x===13)options.deadline=-1;}return {ok:false};}};
    expect(planTrip(w as any,from,to,poor,{coins:100},candidates,3,options)).toBeNull();
    expect(calls).toEqual([11,12,13]);
});

test('a direct plan found before the deadline ends the bank searches is marked truncated',()=>{
    const candidates=[11,12,13,14].map(x=>({x,z:0,level:0})),options={deadline:performance.now()+60_000};
    const direct={ok:true,cost:1_000_000,legs:[]};
    const w={route:(_a:typeof from,b:typeof to)=>{if(b.x===to.x)return direct;if(b.x===12)options.deadline=-1;return {ok:false};}};
    expect(planTripOutcome(w as any,from,to,poor,{coins:100},candidates,3,options)).toEqual({plan:{cost:1_000_000,legs:[]},truncated:true});
    options.deadline=performance.now()+60_000;
    const full={route:(_a:typeof from,b:typeof to)=>b.x===to.x?direct:{ok:false}};
    expect(planTripOutcome(full as any,from,to,poor,{coins:100},candidates,3,options)).toEqual({plan:{cost:1_000_000,legs:[]}});
});

test('routeGain is true only when the second account may take a travel or pass a key door that the first may not', () => {
    const spell: Travel = { id: 's', kind: 'spell', name: 'Far teleport', from: null, to: { x: 2000, z: 0, level: 0 }, coins: 0, needs: [{ skill: 'magic', level: 25 }],
        runes: [{ item: 'lawrune', count: 1 }, { item: 'airrune', count: 3 }], run: { how: 'spell', component: 'magic:far' }, cost: 5 };
    const w = createWorld({ transports: [], doors: [{ id: 1, loc: 'door', x: 5, z: 5, level: 0, kind: 'key', need: { item: 'elenakey' }, trigger: '', src: '' }], travel: [spell], pathLength });
    const mage = { ...poor, skills: { magic: 25 }, counts: { airrune: 3 } };
    // Air runes without a law rune open nothing.
    expect(w.routeGain!(mage, { ...mage, counts: { airrune: 500 } })).toBe(false);
    expect(w.routeGain!(mage, { ...mage, counts: { airrune: 3, lawrune: 1 } })).toBe(true);
    // A law rune does not help below the spell's Magic level.
    expect(w.routeGain!({ ...mage, skills: { magic: 1 } }, { ...mage, skills: { magic: 1 }, counts: { airrune: 3, lawrune: 1 } })).toBe(false);
    expect(w.routeGain!(poor, { ...poor, items: ['elenakey'] })).toBe(true);
    expect(w.routeGain!(poor, poor)).toBe(false);
});

function withdrawalFixture(stock: number, received: number, delay = 0, mode='normal') {
    let tick = 0, held = 7, pending = false, closed = false,open=false,generation=0;
    const row = { id: 995, count: stock };
    const requests: number[] = [];
    const s = {
        tick: () => tick,
        bankObservation:()=>mode==='missing-observation'||!open?null:{generation,items:row.count>0?[row]:[]},
        sdk: { getState: () => ({ inventory: [{ id: 995, count: held }], bank: { isOpen:open,items: [row] } }) },
        bot: {
            openBank: async () => {open=true;generation++;return { success: true };},
            withdrawItem: async (_row: unknown, amount: number) => {
                requests.push(amount);
                if(mode!=='no-debit')row.count -= amount;
                if(mode!=='stale-generation')generation++;
                if (delay) pending = true; else held += received;
                if(mode==='lost-ack')throw Error('lost withdrawal reply');
                return { success: true };
            },
            closeBank: async () => { closed = true;open=false; },
        },
    };
    const wait = async () => {
        tick++;
        if (pending && tick >= delay) { held += received; pending = false; }
    };
    return { s, wait, requests, held: () => held, closed: () => closed };
}

test('a bank stop reports the whole route fare shortage before taking any coins', async () => {
    const f = withdrawalFixture(20, 20);
    expect(await takeItems(f.s, 100, {}, f.wait)).toMatchObject({ ok: false, shortfalls:{995:80} });
    expect(f.requests).toEqual([]);
    expect(f.held()).toBe(7);
    expect(f.closed()).toBe(true);
});

test('a bank row emptied in place does not confirm a withdrawal before the pack receives it', async () => {
    const f = withdrawalFixture(100, 100, 3);
    expect(await takeItems(f.s, 100, {}, f.wait)).toEqual({ ok: true, detail: 'took 995x100' });
    expect(f.s.tick()).toBe(3);
    expect(f.held()).toBe(107);
    expect(f.closed()).toBe(true);
});

test('a bank debit with only partial pack credit cannot satisfy a bank stop', async () => {
    const f = withdrawalFixture(100, 60);
    expect(await takeItems(f.s, 100, {}, f.wait)).toMatchObject({ ok: false, unknown:true });
    expect(f.s.tick()).toBe(5);
});

test('a bank debit without pack credit cannot satisfy a bank stop', async () => {
    const f = withdrawalFixture(100, 0);
    expect(await takeItems(f.s, 100, {}, f.wait)).toMatchObject({ ok: false, unknown:true });
    expect(f.s.tick()).toBe(5);
});

test('a missing travel item holds the route before its full fare is withdrawn', async () => {
    const f = withdrawalFixture(100, 100);
    expect(await takeItems(f.s, 100, { lawrune: 1 }, f.wait)).toMatchObject({ ok: false,shortfalls:{563:1} });
    expect(f.requests).toEqual([]);
    expect(f.closed()).toBe(true);
});

test('an observed empty bank is a known shortage without an empty-bank polling delay',async()=>{
    const f=withdrawalFixture(0,0);
    expect(await takeItems(f.s,10,{lawrune:2},f.wait)).toMatchObject({ok:false,shortfalls:{995:10,563:2}});
    expect(f.s.tick()).toBe(0);
    expect(f.requests).toEqual([]);
});

test('a cached bank row without a current bank observation cannot authorize withdrawal',async()=>{
    const f=withdrawalFixture(100,100,0,'missing-observation');
    expect(await takeItems(f.s,100,{},f.wait)).toMatchObject({ok:false,unknown:true});
    expect(f.requests).toEqual([]);
    expect(f.s.tick()).toBe(10);
    expect(f.closed()).toBe(true);
});

test('pack gain alone and an unchanged bank generation cannot confirm a route withdrawal',async()=>{
    for(const mode of['no-debit','stale-generation']){const f=withdrawalFixture(100,100,0,mode);
        expect(await takeItems(f.s,100,{},f.wait)).toMatchObject({ok:false,unknown:true});
        expect(f.requests).toEqual([100]);
        expect(f.closed()).toBe(true);
    }
});

test('a lost withdrawal reply reconciles a paid route supply without repeating the action',async()=>{
    const f=withdrawalFixture(100,100,0,'lost-ack');
    expect(await takeItems(f.s,100,{},f.wait)).toEqual({ok:true,detail:'took 995x100'});
    expect(f.requests).toEqual([100]);
    expect(f.closed()).toBe(true);
});

test('a caller stop prevents the bank stop from starting a withdrawal',async()=>{
    const f=withdrawalFixture(100,100);
    expect(await takeItems(f.s,100,{},f.wait,{stop:()=>true})).toMatchObject({ok:false});
    expect(f.requests).toEqual([]);
});

test('an expired bank-stop deadline ends observation polling without dispatching a withdrawal',async()=>{
    const f=withdrawalFixture(100,100,0,'missing-observation'),options={deadline:performance.now()+60_000};
    const wait=async()=>{await f.wait();options.deadline=-1;};
    expect(await takeItems(f.s,100,{},wait,options)).toMatchObject({ok:false,unknown:true});
    expect(f.s.tick()).toBe(1);
    expect(f.requests).toEqual([]);
    expect(f.closed()).toBe(true);
});

test('planTrip and itemsFor withdraw a banked covering staff when raw runes are absent and preserve packSlots across 30+ banked items', () => {
    const travelList = loadTravel('');
    const varrockTele = travelList.find(t => t.id.startsWith('spell:varrock_teleport'))!;
    const cw = travelList.find(t => t.id.startsWith('jewellery:ring_of_dueling:Castle Wars'))!;
    const w = createWorld({ transports: [], doors: [], travel: [varrockTele, cw], pathLength });

    // 1) Bank holds staff_of_air, lawrune, firerune (0 airrune). Account has empty pack.
    const teleGoal = { x: varrockTele.to.x + 5, z: varrockTele.to.z, level: 0 };
    const plan = planTrip(
        w,
        from,
        teleGoal,
        { skills: { magic: 30 }, varps: {}, items: [], coins: 0 },
        { coins: 0, items: { lawrune: 2, firerune: 2, staff_of_air: 1 } },
        [bank],
    );
    expect(plan).not.toBeNull();
    expect(plan?.bank?.items).toEqual({ lawrune: 1, firerune: 1, staff_of_air: 1 });

    // 2) Bank holds 30 distinct unrelated items + coins; account holds 1 item and wears ring_of_dueling_1.
    const bankStock30: Record<string, number> = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`junk_${i}`, 1]));
    const cwGoal = { x: cw.to.x + 5, z: cw.to.z, level: 0 };
    const cwPlan = planTrip(
        w,
        from,
        cwGoal,
        { skills: {}, varps: {}, items: ['bronze_sword'], counts: { bronze_sword: 1 }, worn: ['ring_of_dueling_1'], coins: 0 },
        { coins: 500, items: bankStock30 },
        [bank],
    );
    expect(cwPlan).not.toBeNull();
    expect(cwPlan?.legs.some(l => l.kind === 'travel' && l.travel.id === cw.id)).toBe(true);
});

test('bankStopSlotsNeeded and planTripOutcome respect free packSlots before choosing a bank stop', () => {
    expect(bankStopSlotsNeeded({ coins: 0, counts: {}, items: [], packSlots: 0 }, 0, { airrune: 5, lawrune: 1 })).toBe(2);
    expect(bankStopSlotsNeeded({ coins: 0, counts: { airrune: 3 }, items: ['airrune'], packSlots: 1 }, 0, { airrune: 5, lawrune: 1 })).toBe(1);
    expect(bankStopSlotsNeeded({ coins: 0, counts: {}, items: [], packSlots: 0 }, 0, { bronze_sword: 2 })).toBe(2);
    expect(bankStopSlotsNeeded({ coins: 0, counts: {}, items: [], packSlots: 0 }, 100, {})).toBe(1);
    expect(bankStopSlotsNeeded({ coins: 50, counts: {}, items: [], packSlots: 1 }, 100, {})).toBe(0);

    const directWalk: PathLength = (a, b, _bl, tol) => Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - (tol ?? 0));
    const travelList = loadTravel('');
    const varrockTele = travelList.find(t => t.id.startsWith('spell:varrock_teleport'))!;
    const w = createWorld({ transports: [], doors: [], travel: [varrockTele], pathLength: directWalk });
    const start = { x: varrockTele.to.x - 100, z: varrockTele.to.z, level: 0 };
    const localBank = { x: varrockTele.to.x - 95, z: varrockTele.to.z, level: 0 };
    const goal = { x: varrockTele.to.x + 2, z: varrockTele.to.z, level: 0 };
    const baseAcct = { skills: { magic: 30 }, varps: {}, items: ['raw_salmon', 'coins'], counts: { raw_salmon: 27, coins: 300 }, coins: 300 };

    const full = planTripOutcome(w, start, goal, { ...baseAcct, packSlots: 28 }, { coins: 500, items: { airrune: 20, firerune: 5, lawrune: 2 } }, [localBank]);
    expect(full.plan).not.toBeNull();
    expect(full.plan?.bank).toBeUndefined();

    const coinTopUp = planTrip(world, from, to, { skills: {}, varps: {}, items: Array(28).fill('coins'), counts: { coins: 10 }, coins: 10, packSlots: 28 }, { coins: 500 }, [bank]);
    expect(coinTopUp?.bank?.coins).toBe(50);

    const open = planTripOutcome(w, start, goal, { ...baseAcct, packSlots: 25 }, { coins: 500, items: { airrune: 20, firerune: 5, lawrune: 2 } }, [localBank]);
    expect(open.plan?.bank?.items).toEqual({ airrune: 3, firerune: 1, lawrune: 1 });
});

test('the direct search is capped just above the first bank route, and a direct route of the same cost still wins', () => {
    const caps: (number | undefined)[] = [];
    const w = {
        route: (a: { x: number }, b: { x: number }, _acct: unknown, opts?: { maxCost?: number }) => {
            const cost = a.x === from.x && b.x === to.x ? 65 : b.x === bank.x ? 5 : 50;
            if (a.x === from.x && b.x === to.x) caps.push(opts?.maxCost);
            return cost < (opts?.maxCost ?? Infinity) ? { ok: true as const, legs: [], cost } : { ok: false as const, reason: 'no_route' as const };
        },
        blockedDoors: () => [],
    };
    const p = planTrip(w as any, from, to, poor, { coins: 100 }, [bank])!;
    expect(caps[0]).toBeCloseTo(60, 3);
    expect(caps[1]).toBeCloseTo(65, 3);
    expect(p.bank).toBeUndefined();
    expect(p.cost).toBe(65);
});

test('a first bank route that costs more than the direct route does not end the search at the initial group', () => {
    // Direct 100. The first three banks give 211, the fourth gives 31: the fourth must still be searched.
    const banks = [11, 12, 13, 14].map(x => ({ x, z: 0, level: 0 }));
    const w = {
        route: (a: { x: number }, b: { x: number }, _acct: unknown, opts?: { maxCost?: number }) => {
            const cost = a.x === from.x && b.x === to.x ? 100 : b.x === to.x ? (a.x === 14 ? 20 : 200) : 1;
            return cost < (opts?.maxCost ?? Infinity) ? { ok: true as const, legs: [], cost } : { ok: false as const, reason: 'no_route' as const };
        },
        blockedDoors: () => [],
    };
    const p = planTrip(w as any, from, to, poor, { coins: 100 }, banks, 3)!;
    expect(p.bank?.at).toEqual(banks[3]);
    expect(p.cost).toBe(1 + 10 + 20);
});

test('a direct route at or under every bank lower bound skips the bank searches and returns the same plan', () => {
    // Direct 100. Each bank stop costs at least fromStart + BANK_STOP_COST (10) + toGoal.
    const banks = [11, 12, 13].map(x => ({ x, z: 0, level: 0 }));
    const make = (bound: { from: number; to: number }, legCost: { there: number; on: number }) => {
        const searched: number[] = [];
        const w = {
            route: (a: { x: number }, b: { x: number }, _acct: unknown, opts?: { maxCost?: number }) => {
                searched.push(b.x);
                const cost = a.x === from.x && b.x === to.x ? 100 : b.x === to.x ? legCost.on : legCost.there;
                return cost < (opts?.maxCost ?? Infinity) ? { ok: true as const, legs: [], cost } : { ok: false as const, reason: 'no_route' as const };
            },
            blockedDoors: () => [],
            lowerBounds: () => ({ fromStart: () => bound.from, toGoal: () => bound.to }),
        };
        return { w, searched };
    };
    // Floor 40 + 10 + 50 = 100: a tie goes to the direct route, so no bank is searched.
    const tie = make({ from: 40, to: 50 }, { there: 40, on: 50 });
    const direct = planTripOutcome(tie.w as any, from, to, poor, { coins: 100 }, banks, 3);
    expect(direct).toEqual({ plan: { cost: 100, legs: [] } });
    expect(tie.searched.filter(x => banks.some(b => b.x === x))).toEqual([]);
    // Floor 20 + 10 + 30 = 60 < 100: the banks are searched, and the cheaper bank stop wins as before.
    const under = make({ from: 20, to: 30 }, { there: 20, on: 30 });
    const banked = planTripOutcome(under.w as any, from, to, poor, { coins: 100 }, banks, 3);
    expect(banked.plan?.bank?.at).toEqual(banks[0]);
    expect(banked.plan?.cost).toBe(60);
    expect(under.searched.some(x => banks.some(b => b.x === x))).toBe(true);
});

test('lowerBounds.gain bounds a route through the travel that the bank coins open, and is Infinity with nothing to open', () => {
    const lb = world.lowerBounds!(from, to, poor, { ...poor, coins: 1000 });
    const viaBoat = lb.fromStart(boat.from!) + boat.cost + lb.toGoal(boat.to);
    expect(lb.gain!()).toBe(viaBoat);
    expect(viaBoat).toBeGreaterThanOrEqual(boat.cost);
    expect(viaBoat).toBeLessThan(boat.cost + 2 * 10 + 1);
    expect(lb.gainToGoal!()).toBe(boat.cost + lb.toGoal(boat.to));
    expect(world.lowerBounds!(from, to, poor, poor).gain!()).toBe(Infinity);
    expect(world.lowerBounds!(from, to, poor, poor).gainToGoal!()).toBe(Infinity);
    expect(world.lowerBounds!(from, to, { ...poor, coins: 500 }, { ...poor, coins: 1500 }).gain!()).toBe(Infinity);
    // When both accounts hold coins and the bank adds more, multi-fare bank stops stay bounded by fare travels.
    expect(world.lowerBounds!(from, to, { ...poor, coins: 500 }, { ...poor, coins: 1500 }).gainToGoal!()).toBe(boat.cost + lb.toGoal(boat.to));
});

test('gainToGoal ranks departure banks ahead of destination-adjacent banks and tightens there maxCost by lbTo', () => {
    const start = { x: 0, z: 0, level: 0 };
    const goal = { x: 300, z: 0, level: 0 };
    const destBank = { x: 299, z: 0, level: 0 };
    const startBank = { x: 1, z: 0, level: 0 };
    const farBank = { x: 150, z: 0, level: 0 };
    const calls: { fromX: number; toX: number; maxCost?: number }[] = [];
    const w = {
        route: (a: { x: number }, b: { x: number }, _acct: unknown, opts?: { maxCost?: number }) => {
            calls.push({ fromX: a.x, toX: b.x, maxCost: opts?.maxCost });
            if (a.x === start.x && b.x === startBank.x) return { ok: true as const, legs: [], cost: 1 };
            if (a.x === startBank.x && b.x === goal.x) return { ok: true as const, legs: [], cost: 400 };
            if (a.x === start.x && b.x === farBank.x) {
                const c = 250;
                return c < (opts?.maxCost ?? Infinity) ? { ok: true as const, legs: [], cost: c } : { ok: false as const, reason: 'no_route' as const };
            }
            return { ok: false as const, reason: 'no_route' as const };
        },
        blockedDoors: () => [],
        lowerBounds: () => ({
            fromStart: (b: { x: number }) => b.x,
            toGoal: (b: { x: number }) => Math.max(0, goal.x - b.x),
            gain: () => 300,
            gainToGoal: () => 200,
        }),
    };
    const out = planTripOutcome(w as any, start, goal, poor, { coins: 1000 }, [destBank, farBank, startBank], 3);
    expect(out.plan?.bank?.at).toEqual(startBank);
    expect(out.plan?.cost).toBe(411);
    // Departure bank (effTotal = 1 + max(299, 200) = 300) is probed first, ahead of destBank (299 + 200 = 499).
    const firstBankCall = calls.find(c => c.fromX === start.x && c.toX !== goal.x);
    expect(firstBankCall).toEqual({ fromX: start.x, toX: startBank.x, maxCost: undefined });
    // Secondary bank `there` search tightens `thereBound` (411 - 10 = 401) by `lbTo(farBank) = 150` -> `251`.
    const farCall = calls.find(c => c.fromX === start.x && c.toX === farBank.x);
    expect(farCall?.maxCost).toBe(251);
});

test('a direct route under the gain bound skips bank searches whose own bounds are lower', () => {
    // Bank bounds give a floor of 20 + 10 + 30 = 60 < 100, but no bank stop opens a travel before cost 95: floor 105.
    const banks = [11, 12, 13].map(x => ({ x, z: 0, level: 0 }));
    const run = (gain: number) => {
        const searched: number[] = [];
        const w = {
            route: (a: { x: number }, b: { x: number }, _acct: unknown, opts?: { maxCost?: number }) => {
                searched.push(b.x);
                const cost = a.x === from.x && b.x === to.x ? 100 : b.x === to.x ? 30 : 20;
                return cost < (opts?.maxCost ?? Infinity) ? { ok: true as const, legs: [], cost } : { ok: false as const, reason: 'no_route' as const };
            },
            blockedDoors: () => [],
            lowerBounds: () => ({ fromStart: () => 20, toGoal: () => 30, gain: () => gain }),
        };
        return { out: planTripOutcome(w as any, from, to, poor, { coins: 100 }, banks, 3), banks: searched.filter(x => banks.some(b => b.x === x)) };
    };
    const skipped = run(95);
    expect(skipped.out).toEqual({ plan: { cost: 100, legs: [] } });
    expect(skipped.banks).toEqual([]);
    // A gain of 40 (floor 60) keeps the bank searches, and the bank stop of 20 + 10 + 30 = 60 wins.
    const searched = run(40);
    expect(searched.out.plan?.cost).toBe(60);
    expect(searched.banks.length).toBeGreaterThan(0);
});

test('a fare stop in the tick the walk left the bank waits a tick and opens the bank before its withdrawal', async () => {
    // Bench extra:legends-wall-resume-laws: leaveBank closed the bank at tick 823, and the fare stop of the walk sent
    // its 400-coin Withdraw-X in the same tick on the state that still read the bank open.
    let tick = 823, serverOpen = true, held = 0, generation = 1;
    const row = { id: 995, count: 5000 };
    const log: string[] = [];
    const s = {
        tick: () => tick,
        bankObservation: () => serverOpen ? { generation, items: [row] } : null,
        // The state of a tick: the close asked in tick 823 shows from tick 824 on.
        sdk: { getState: () => ({ tick, inventory: [{ id: 995, count: held }], bank: { isOpen: serverOpen || tick === 823, items: [row] } }) },
        direct: async (a: { type: string }) => { log.push(a.type); if (a.type === 'closeModal') serverOpen = false; return { success: true }; },
        bot: {
            openBank: async () => { log.push(`open@${tick}`); serverOpen = true; generation++; return { success: true }; },
            withdrawItem: async (_row: unknown, amount: number) => {
                log.push(`withdraw@${tick}`);
                if (!serverOpen) return { success: false, message: 'Timeout waiting for count dialog' };
                row.count -= amount; held += amount; generation++;
                return { success: true };
            },
            closeBank: async () => { log.push('closeBank'); serverOpen = false; },
        },
    };
    const wait = async () => { tick++; };
    await leaveBank(s);
    expect(bankLeftThisTick(s)).toBe(true);
    expect(await takeItems(s, 400, {}, wait)).toEqual({ ok: true, detail: 'took 995x400' });
    expect(log).toEqual(['closeModal', 'open@824', 'withdraw@824', 'closeBank']);
    expect(held).toBe(400);
});

function closingBankFixture(credit: number) {
    // Route chain 03-thieve-knights, elena walk from the Ardougne north bank: the bank stop withdrew 1 law, and the bank
    // closed in the same tick (the sweep's leaveBank). The pack held the law, and the bank view was gone.
    let tick = 0, serverOpen = true, held = 0, generation = 5;
    const row = { slot: 0, id: 563, count: 3 };
    const s = {
        tick: () => tick,
        onTick: () => () => {},
        bankObservation: () => serverOpen ? { generation, items: [row] } : null,
        sdk: { getState: () => ({ tick, inventory: held ? [{ id: 563, count: held }] : [], bank: { isOpen: serverOpen, items: [row] } }) },
        direct: async (a: { type: string; amount?: number }) => {
            if (a.type === 'bankWithdraw') { held += credit; row.count -= credit; serverOpen = false; }
            return { success: true };
        },
        bot: { openBank: async () => ({ success: true }), withdrawItem: async () => ({ success: true }), closeBank: async () => {} },
    };
    return { s, wait: async () => { tick++; } };
}

test('a bank stop whose bank closes in the tick of the withdrawal reads the result from the pack', async () => {
    const f = closingBankFixture(1);
    expect(await takeItems(f.s as any, 0, { lawrune: 1 }, f.wait)).toEqual({ ok: true, detail: 'took 563x1' });
    // Before, the wait ran its 5 ticks for a bank view that never came (tick 38820 to 38825).
    expect(f.s.tick()).toBeLessThan(2);
});

test('a bank stop in the tick the walk left the bank sends a withdrawal of 1 at once', async () => {
    // Route chain 03-thieve-knights, tick 38820: closeModal "leave bank", then bankWithdraw 1 of the law in the same
    // tick. The server served the withdrawal before it closed the bank.
    let tick = 38820, serverOpen = true, held = 0;
    const row = { slot: 144, id: 563, count: 3 };
    const log: string[] = [];
    const s = {
        tick: () => tick,
        onTick: () => () => {},
        bankObservation: () => serverOpen ? { generation: 9, items: [row] } : null,
        sdk: { getState: () => ({ tick, inventory: held ? [{ id: 563, count: held }] : [], bank: { isOpen: serverOpen, items: [row] } }) },
        direct: async (a: { type: string }) => {
            log.push(`${a.type}@${tick}`);
            if (a.type === 'bankWithdraw') { held += 1; row.count -= 1; }
            return { success: true };
        },
        bot: { openBank: async () => { log.push(`open@${tick}`); return { success: true }; }, withdrawItem: async () => ({ success: true }), closeBank: async () => {} },
    };
    await leaveBank(s);
    const wait = async () => { tick++; serverOpen = false; };
    expect(await takeItems(s as any, 0, { lawrune: 1 }, wait)).toEqual({ ok: true, detail: 'took 563x1' });
    expect(log).toEqual(['closeModal@38820', 'bankWithdraw@38820']);
    expect(tick).toBe(38821);
});

test('a bank stop whose bank closes with nothing in the pack still reports an unknown outcome', async () => {
    const f = closingBankFixture(0);
    expect(await takeItems(f.s as any, 0, { lawrune: 1 }, f.wait)).toMatchObject({ ok: false, unknown: true, detail: 'withdraw outcome unknown 563:0/1' });
});

test('settledTake needs the exact pack gain, and the bank debit while the bank reads open', () => {
    const obs = { generation: 6, items: [] };
    expect(settledTake(null, 5, 1, 1, () => false)).toBe(true);
    expect(settledTake(null, 5, 2, 1, () => true)).toBe(false);
    expect(settledTake(obs, 5, 1, 1, () => true)).toBe(true);
    expect(settledTake(obs, 5, 1, 1, () => false)).toBe(false);
    expect(settledTake(obs, 6, 1, 1, () => true)).toBe(false);
});

test('takeItems decomposes <=5-packet fare amounts (20 coins) through withdrawBatchFast without bot.withdrawItem', async () => {
    let tick = 0, held = 0, generation = 1;
    const row = { slot: 133, id: 995, count: 581 };
    const directCalls: any[] = [];
    let botWithdrawCalls = 0;
    const inbox: any[] = [];
    const s = {
        tick: () => tick,
        onTick: () => () => {},
        bankObservation: () => ({ generation, items: [{ id: 995, count: row.count }] }),
        sdk: { getState: () => ({ tick, inventory: held ? [{ id: 995, count: held }] : [], bank: { isOpen: true, noteMode: false, items: [row] } }) },
        direct: async (a: any) => { directCalls.push(a); inbox.push(a); return { success: true }; },
        bot: {
            openBank: async () => ({ success: true }),
            withdrawItem: async (_row: unknown, n: number) => { botWithdrawCalls++; row.count -= n; held += n; generation++; return { success: true }; },
            closeBank: async () => {},
        },
    };
    const wait = async (n: number) => {
        for (let k = 0; k < n; k++) {
            tick++;
            for (const a of inbox.splice(0, 5)) {
                if (a.type === 'bankWithdraw') { row.count -= a.amount; held += a.amount; generation++; }
            }
        }
    };
    expect(await takeItems(s as any, 20, {}, wait, { keepOpen: true })).toEqual({ ok: true, detail: 'took 995x20' });
    expect(botWithdrawCalls).toBe(0);
    expect(directCalls.map(a => ({ type: a.type, amount: a.amount }))).toEqual([
        { type: 'bankWithdraw', amount: 10 },
        { type: 'bankWithdraw', amount: 10 },
    ]);
    expect(tick).toBe(1);
});

test('takeItems enforces a tick-bounded deadline in fast lockstep even while wall-clock deadline has not expired', async () => {
    let tick = 0, closeCalls = 0;
    const listeners = new Set<() => void>();
    const row = { slot: 0, id: 995, count: 5000 };
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => ({ generation: 1, items: [row] }),
        sdk: { getState: () => ({ tick, inventory: [], bank: { isOpen: true, items: [row] } }) },
        bot: {
            openBank: async () => ({ success: true }),
            // Simulates a stalled Withdraw-X count dialog that never resolves on its own.
            withdrawItem: () => new Promise<never>(() => {}),
            closeBank: async () => { closeCalls++; },
        },
    };
    const timer = setInterval(() => {
        tick++;
        for (const cb of [...listeners]) cb();
    }, 2);
    try {
        const raced = await Promise.race([
            takeItems(s as any, 400, {}, async () => {}, { deadline: performance.now() + 60_000, timeoutTicks: 6 }),
            new Promise<'hung'>(r => setTimeout(() => r('hung'), 400)),
        ]);
        expect(raced).toEqual({ ok: false, detail: 'bank stop deadline', unknown: true });
        expect(tick).toBeLessThanOrEqual(12);
        expect(closeCalls).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('a bank stop in the tick the walk left the bank decomposes 20 coins into two instant 10-coin packets', async () => {
    let tick = 411, serverOpen = true, held = 0;
    const row = { slot: 133, id: 995, count: 581 };
    const log: string[] = [];
    const s = {
        tick: () => tick,
        onTick: () => () => {},
        bankObservation: () => serverOpen ? { generation: 10, items: [row] } : null,
        sdk: { getState: () => ({ tick, inventory: held ? [{ id: 995, count: held }] : [], bank: { isOpen: serverOpen, noteMode: false, items: [row] } }) },
        direct: async (a: { type: string; amount?: number }) => {
            log.push(`${a.type}:${a.amount ?? ''}@${tick}`);
            if (a.type === 'bankWithdraw' && a.amount) { held += a.amount; row.count -= a.amount; }
            return { success: true };
        },
        bot: { openBank: async () => { log.push(`open@${tick}`); return { success: true }; }, withdrawItem: async () => ({ success: true }), closeBank: async () => {} },
    };
    await leaveBank(s);
    const wait = async () => { tick++; serverOpen = false; };
    expect(await takeItems(s as any, 20, {}, wait)).toEqual({ ok: true, detail: 'took 995x20' });
    expect(log).toEqual(['closeModal:@411', 'bankWithdraw:10@411', 'bankWithdraw:10@411']);
    expect(tick).toBe(412);
});

test('a 5-packet bank stop in the tick the walk left the bank waits a tick instead of overflowing the 5-USER_EVENT cap', async () => {
    let tick = 411, serverOpen = true, generation = 10, held = 0;
    const row = { slot: 133, id: 995, count: 581 };
    const log: string[] = [];
    const s = {
        tick: () => tick,
        onTick: () => () => {},
        bankObservation: () => serverOpen ? { generation, items: [row] } : null,
        sdk: { getState: () => ({ tick, inventory: held ? [{ id: 995, count: held }] : [], bank: { isOpen: serverOpen, noteMode: false, items: [row] } }) },
        direct: async (a: { type: string; amount?: number }) => {
            log.push(`${a.type}:${a.amount ?? ''}@${tick}`);
            if (a.type === 'bankWithdraw' && a.amount && serverOpen) { held += a.amount; row.count -= a.amount; generation++; }
            return { success: true };
        },
        bot: {
            openBank: async () => { log.push(`open@${tick}`); serverOpen = true; generation++; return { success: true }; },
            withdrawItem: async () => ({ success: true }),
            closeBank: async () => { log.push(`close@${tick}`); serverOpen = false; },
        },
    };
    await leaveBank(s);
    const wait = async () => {
        tick++;
        if (tick === 412) serverOpen = false;
    };
    expect(await takeItems(s as any, 50, {}, wait, { keepOpen: true })).toEqual({ ok: true, detail: 'took 995x50' });
    expect(log).toEqual([
        'closeModal:@411',
        'open@412',
        'bankWithdraw:10@412',
        'bankWithdraw:10@412',
        'bankWithdraw:10@412',
        'bankWithdraw:10@412',
        'bankWithdraw:10@412',
    ]);
    expect(tick).toBe(412);
});

test('each tile inside the walls of Shilo Village knows its bank', () => {
    // A stop at the gem rock 2825,3003 went for a bank outside with no coin for the cart, and Legends' Quest stopped for good.
    const shilo = (x: number, z: number) => knownBanksFor({ x, z, level: 0 }).some(b => b.x === 2852 && b.z === 2955);
    for (const [x, z] of [[2824, 3003], [2876, 3004], [2822, 3006], [2870, 2972], [2852, 2957]] as const) expect(shilo(x, z)).toBe(true);
    // The yards at the gates, the cart and the jungle.
    for (const [x, z] of [[2870, 2952], [2872, 2957], [2876, 2958], [2879, 2951], [2820, 3006], [2816, 2941]] as const) expect(shilo(x, z)).toBe(false);
});
