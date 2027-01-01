import { expect, test } from 'bun:test';
import { clickTile, followStep, leadStep, stepMap, stepsFrom, type CanStep } from './npc-lead';
import { curtainWant, deputy, helperEnds, inPocketReach, keepWayOut, supplierAsks, KnockoutCrew, BANDIT_DEN, inDen, innerWant, MENAPHITE_DEN, openWhenFree, SLEEP_TICKS, planPocket, PlayerOrder, shutOut, Sleepers, southBandit, southEnd, southStep, townBase } from './thieving-knockout-lib';
import { knockoutHelperSaves } from './measure/specialist-gathering-cases';
import { KNOCKOUT_THIEF_KIT, parseKnockoutArgs } from './thieving-knockout-specialist';
import { nextStop, stepsTo, type Stop } from './thieving-market-lib';
import { initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';

const A = 1, B = 2;

test('A sleep ends five ticks after the blow, and the next blow counts from that tick', () => {
    const s = new Sleepers();
    expect(s.awake(A, 0)).toBe(true);
    s.blow(A, 10);
    expect([10, 11, 14, 15].map(t => s.safe(A, t))).toEqual([false, true, true, false]);
    expect(s.awake(A, 10 + SLEEP_TICKS)).toBe(true);
});

test('A blow does not take back the end of an earlier failed blow', () => {
    const s = new Sleepers();
    s.glance(A, 10); // he gets up at 20
    s.blow(A, 17);
    expect(s.until(A)).toBe(20);
    s.blow(A, 20); // the blow of 17 still ends at 22
    expect(s.until(A)).toBe(22);
    s.blow(A, 22);
    expect(s.until(A)).toBe(25);
});

test('Two sleeps never end in one tick or in two ticks that follow each other', () => {
    for (let first = 0; first < SLEEP_TICKS; first++) {
        const s = new Sleepers();
        s.blow(B, 100);
        const blows: Record<number, number[]> = { [A]: [], [B]: [100] };
        for (let t = 100 + first; t < 140; t++) for (const [x, y] of [[A, B], [B, A]] as const) {
            if (s.due(x, y, t)) { s.blow(x, t); blows[x]!.push(t); }
        }
        const late = blows[A]!.filter(t => t > 110);
        expect(late.length).toBeGreaterThan(3);
        for (const t of late) for (const o of blows[B]!) expect(Math.abs(t - o)).toBeGreaterThan(1);
        for (let t = 112; t < 135; t++) expect(s.awake(A, 200) && blows[A]!.concat(blows[B]!).some(k => k < t && t < k + SLEEP_TICKS)).toBe(true);
    }
});

test('An npc that follows takes one straight step and stops at a wall', () => {
    const open: CanStep = () => true, wall: CanStep = () => false;
    initPathfinding();
    expect(followStep({ x: 3300, z: 3100 }, { x: 3304, z: 3104 }, open)).toEqual({ x: 3301, z: 3101 });
    expect(followStep({ x: 3300, z: 3100 }, { x: 3304, z: 3104 }, wall)).toEqual({ x: 3300, z: 3100 });
});

test('The leader finds a way through the door of the bandits for both of them', () => {
    initPathfinding();
    const can = stepMap(), both = (n: { x: number; z: number }, l: { x: number; z: number }) => inDen(BANDIT_DEN, n) && inDen(BANDIT_DEN, l);
    // No wall keeps the bandit in the door, so he slides to its side when the leader does not stand straight behind it.
    expect(followStep({ x: 3358, z: 2999 }, { x: 3357, z: 3001 }, can)).toEqual({ x: 3357, z: 2999 });
    for (const [n, l] of [[[3357, 2998], [3358, 2999]], [[3358, 2999], [3358, 3000]], [[3359, 2999], [3358, 3000]], [[3357, 2999], [3357, 3001]], [[3358, 2998], [3358, 2999]]] as const) {
        let npc = { x: n[0] as number, z: n[1] as number }, leader = { x: l[0] as number, z: l[1] as number }, ticks = 0;
        for (; ticks < 30 && !both(npc, leader); ticks++) [npc, leader] = [followStep(npc, leader, can), leadStep(npc, leader, both, can, can)?.to ?? BANDIT_DEN.within];
        expect(ticks).toBeLessThanOrEqual(20);
    }
});

test('A leader brings a thug on who is caught on a fence of the street', () => {
    initPathfinding();
    const goal = MENAPHITE_DEN.approach[0]!, can = stepMap(), left = stepsFrom(goal, can, 30);
    for (const start of [{ x: 3350, z: 2964 }, { x: 3345, z: 2964 }, { x: 3354, z: 2962 }]) {
        let npc = start, leader = goal, ticks = 0;
        for (; ticks < 30 && left(npc) > 2; ticks++) {
            const from = left(npc), to = leadStep(npc, leader, n => left(n) <= Math.max(1, from - 2), can, can, 5)?.to ?? npc;
            npc = followStep(npc, leader, can);
            leader = to;
        }
        expect(left(npc)).toBeLessThanOrEqual(2);
    }
});

test('The leader takes a bandit of the south also from the shut house, and else the one who stands furthest south', () => {
    const seen = (tiles: Record<number, [number, number]>) => (place: number) => tiles[place] && { x: tiles[place]![0], z: tiles[place]![1] };
    const street = { 33: [3355, 2995], 28: [3356, 2993] } satisfies Record<number, [number, number]>;
    expect(southBandit(seen({ ...street, 47: [3357, 2980], 32: [3362, 2982] }))?.[0]).toBe(32);
    expect(southBandit(seen({ ...street, 47: [3357, 2980], 32: [3362, 2982] }), 32)?.[0]).toBe(47);
    expect(southBandit(seen(street))?.[0]).toBe(28);
    expect(southBandit(seen({}))).toBeUndefined();
});

test('A leader brings a bandit to the south end, along the street and out of the house', () => {
    initPathfinding();
    const can = stepMap();
    for (const [start, guide, others, spawn] of [
        [{ x: 3356, z: 2994 }, { x: 3356, z: 2991 }, [], 2994],
        [{ x: 3356, z: 2993 }, { x: 3356, z: 2991 }, [{ x: 3356, z: 2994 }], 3000],
        [{ x: 3357, z: 2984 }, { x: 3358, z: 2984 }, [{ x: 3362, z: 2983 }], 2987],
        [{ x: 3355, z: 2980 }, { x: 3356, z: 2980 }, [], 2988],
    ] as const) {
        const left = stepsFrom(southEnd(spawn), can, 30), street = stepMap(others);
        expect(left(start)).toBeLessThan(Infinity);
        let npc: { x: number; z: number } = start, leader: { x: number; z: number } = guide, ticks = 0;
        for (; ticks < 40 && left(npc) > 1; ticks++) [npc, leader] = [followStep(npc, leader, street), southStep(npc, leader, left, others)];
        expect({ start, left: left(npc) <= 1 }).toEqual({ start, left: true });
    }
});

test('The inner curtain opens for the thug of the house who is caught in it, and for nobody else', () => {
    expect(innerWant(true, true, true)).toBe('open');
    expect(innerWant(false, true, true)).toBeUndefined();
    expect(innerWant(true, false, true)).toBeUndefined();
    expect(innerWant(false, false, true)).toBeUndefined();
    expect(innerWant(false, false, false)).toBe('shut');
    expect(innerWant(true, false, false)).toBeUndefined();
    // The thief himself is behind it.
    expect(innerWant(true, false, false, true)).toBe('open');
    expect(innerWant(false, false, false, true)).toBeUndefined();
});

test('The curtain shuts behind a thug who came in by himself while the leader was on his way out', () => {
    const calm = { guest: false, evict: false, evicting: false, inside: false, fetching: false };
    expect(curtainWant(calm)).toBe('shut');
    expect(curtainWant({ ...calm, fetching: true })).toBe('open');
    expect(curtainWant({ ...calm, fetching: true, inside: true })).toBe('shut');
    expect(curtainWant({ ...calm, inside: true, guest: true })).toBe('open');
    expect(curtainWant({ ...calm, inside: true, evict: true })).toBe('shut');
    expect(curtainWant({ ...calm, inside: true, evict: true, evicting: true })).toBe('open');
});

test('The curtain waits for a thief in the street, and not for one in the back room', () => {
    expect(shutOut(BANDIT_DEN, BANDIT_DEN.within)).toBe(false);
    expect(shutOut(BANDIT_DEN, BANDIT_DEN.curtain)).toBe(true);
    expect(shutOut(MENAPHITE_DEN, MENAPHITE_DEN.curtain)).toBe(true);
    expect(shutOut(MENAPHITE_DEN, MENAPHITE_DEN.inner!)).toBe(false);
});

test('The thief plans his pockets and needs about two ticks for each, wherever the two sleep', () => {
    const can = (from: { x: number; z: number }, dx: number, dz: number) => from.x + dx >= 3348 && from.x + dx <= 3351 && from.z + dz >= 2953 && from.z + dz <= 2956;
    const run = (tiles: [{ x: number; z: number }, { x: number; z: number }], ends: [number, number], ticks: number) => {
        let me = { x: 3349, z: 2955 }, picks = 0;
        for (let t = 0; t < ticks;) {
            const move = planPocket(me, t, tiles.map((tile, i) => ({ index: i, tile, worth: 1, safe: (k: number) => (k - ends[i]! + 50) % 5 !== 0 })), can);
            if (!move) { t++; continue; }
            if ('step' in move) { me = move.step; t++; continue; }
            const tile = tiles[move.pick]!;
            me = clickTile(me, tile, can)!.to; picks++; t += 2;
        }
        return ticks / picks;
    };
    for (const ends of [[0, 2], [0, 3], [1, 3]] as [number, number][]) {
        expect(run([{ x: 3348, z: 2955 }, { x: 3348, z: 2956 }], ends, 200)).toBeLessThan(2.3);
        expect(run([{ x: 3349, z: 2956 }, { x: 3350, z: 2956 }], ends, 200)).toBe(2);
        expect(run([{ x: 3348, z: 2956 }, { x: 3351, z: 2956 }], ends, 200)).toBe(2);
    }
    expect(planPocket({ x: 3348, z: 2956 }, 0, [{ index: 1, tile: { x: 3348, z: 2956 }, worth: 1, safe: () => true }], can)).toEqual({ pick: 1 });
    expect(planPocket({ x: 3348, z: 2956 }, 0, [], can)).toBeUndefined();
});

test('The people with a name give the place of each thug in the list of the town', () => {
    expect(townBase([{ name: 'Menaphite Thug', index: 4358 }, { name: 'Ali the Camel Man', index: 4360 }, { name: 'Drunken Ali', index: 4380 }])).toBe(4341);
    expect(townBase([{ name: 'Ali the Camel Man', index: 4360 }, { name: 'Drunken Ali', index: 4381 }])).toBeUndefined();
    expect(townBase([{ name: 'Menaphite Thug', index: 4358 }])).toBeUndefined();
});

test('The next stall is the one of the best round, and a bare stall waits', () => {
    const near = (x: number): Stop['from'] => t => Math.abs(t.x - x);
    const stops: Stop[] = [
        { stall: 0, xp: 400, ready: 0, from: near(0), tile: { x: 0, z: 0 }, respawn: 8 },
        { stall: 1, xp: 400, ready: 0, from: near(4), tile: { x: 4, z: 0 }, respawn: 8 },
    ];
    expect(nextStop({ x: 0, z: 0 }, 0, stops, 2)?.stall).toBe(0);
    expect(nextStop({ x: 0, z: 0 }, 0, [{ ...stops[0]!, ready: 40 }, stops[1]!], 2)?.stall).toBe(1);
    expect(nextStop({ x: 0, z: 0 }, 0, [], 2)).toBeUndefined();
});

test('The steps of the market go round a wall', () => {
    const goal = { x: 2660, z: 3300 }, steps = stepsTo(goal, (x, z) => x !== 2662 || z > 3305);
    expect(steps.get(2660 * 4096 + 3300)).toBe(0);
    expect(steps.get(2664 * 4096 + 3300)!).toBeGreaterThan(4);
});

test('The arguments need four helpers for the two houses and one part for each account', () => {
    const crew = ['CREW=a,b,c,d'];
    expect(parseKnockoutArgs(['thief', 'supplier', ...crew])).toMatchObject({ account: 'thief', supplier: 'supplier', crew: ['a', 'b', 'c', 'd'] });
    expect(() => parseKnockoutArgs(['thief', 'supplier', 'CREW=a,b,c'])).toThrow('usage');
    expect(() => parseKnockoutArgs(['a', 'supplier', ...crew])).toThrow('one part');
});

test('The kit of the thief leaves five places for Tribal Totem', () => {
    const places = Object.entries(KNOCKOUT_THIEF_KIT).reduce((n, [id, count]) => n + (Number(id) === 995 ? 1 : count), 0);
    expect(places).toBeLessThanOrEqual(23);
});

test('A rehearsal gives the names of the helpers in the order of their saves', () => {
    const made = Array.from({ length: 9 }, (_, i) => `n${i}`);
    const args = parseKnockoutArgs(['Thief'], { PRACTICE_SUPPLIER: made.join(), CAP: '1700' });
    expect([args.supplier, args.guards, args.crew, args.cap]).toEqual(['n0', ['n1', 'n2', 'n3', 'n4'], ['n5', 'n6', 'n7', 'n8'], 1700]);
    // A live launch with nine holders gives all names in SUPPLIER (liveJobEnv in tools/specialist-launch.ts).
    expect(parseKnockoutArgs(['Thief'], { SUPPLIER: made.join(), CAP: '1700' })).toEqual(args);
    expect(parseKnockoutArgs(['Thief'], { SUPPLIER: 's', GUARDS: 'a,b', CREW: 'c,d,e,f' }).supplier).toBe('s');
    expect(knockoutHelperSaves()).toHaveLength(9);
});

test('The last helper of the crew does the job of one who left or is not there yet', () => {
    expect(deputy(2, 4, new Set())).toBe(2);
    expect(deputy(0, 4, new Set([0]))).toBe(3);
    expect(deputy(3, 4, new Set([3]))).toBe(2);
    expect(deputy(1, 4, new Set([1, 3]))).toBe(2);
});

test('The thief takes the way round the furniture to a bandit in the far corner', () => {
    const { min, max, furniture } = BANDIT_DEN, sleep = new Sleepers();
    sleep.blow(1, 100, true);
    const room = (from: { x: number; z: number }, dx: number, dz: number) => {
        const free = (x: number, z: number) => x >= min.x && x <= max.x && z >= min.z && z <= max.z && !furniture.some(f => f.x === x && f.z === z);
        return free(from.x + dx, from.z + dz) && (!dx || !dz || (free(from.x + dx, from.z) && free(from.x, from.z + dz)));
    };
    expect(planPocket({ x: 3358, z: 3000 }, 101, [{ index: 1, tile: { x: 3356, z: 3004 }, worth: 1, safe: t => sleep.sleeps(1, t, 102) }], room)).toEqual({ pick: 1 });
});

test('A pocket in the tick of the next blow counts only with the race', () => {
    const sleep = new Sleepers(), end = 10 + SLEEP_TICKS;
    sleep.blow(1, 10, true);
    expect([false, true].map(race => sleep.sleeps(1, end, end, race))).toEqual([false, true]);
    // The blow did not come: he is awake.
    expect(sleep.sleeps(1, end + 1, end + 1, true)).toBe(false);
    // A later end counts as a new blow in both cases, and its own tick only with the race.
    expect([false, true].map(race => sleep.sleeps(1, end + SLEEP_TICKS, end + 1, race))).toEqual([false, true]);
});

test('A pocket in the tick of a blow is safe with a helper who was seen before the thief', () => {
    const order = new PlayerOrder();
    order.struck(0, 5, true); order.struck(1, 5, false);
    expect(order.safe([0, 1])).toBe(false);
    // The word of the thief can come before that of the striker, or after it.
    order.probed(10); order.struck(1, 10, true);
    expect(order.safe([1])).toBe(true);
    // Helper 0 comes before helper 1, so he comes before the thief too. Nobody knows that of helper 2.
    expect(order.safe([0])).toBe(true);
    expect(order.safe([2])).toBe(false);
    // Helper 2 struck in place of the others, and the pocket failed: that says nothing about them.
    order.struck(2, 15, true); order.lost(15);
    expect(order.safe([0, 1])).toBe(true);
    order.struck(1, 20, true); order.lost(20);
    expect(order.safe([0, 1])).toBe(false);
});

test('A new order of the helpers makes the thief ask again', () => {
    const order = new PlayerOrder();
    order.struck(0, 5, true); order.struck(1, 5, false); order.probed(5);
    expect(order.safe([0])).toBe(true);
    order.struck(0, 10, false); order.struck(1, 10, true);
    expect(order.safe([0, 1])).toBe(false);
});

test('Two ends within one sleep: the next blow waits for the second one', () => {
    const sleep = new Sleepers();
    sleep.blow(1, 10);
    sleep.up(1, 13);
    // The end of the first sleep comes at 15. A blow at 13 would last until 15 only.
    expect(sleep.due(1, undefined, 13)).toBe(false);
    expect(sleep.nextBlow(1)).toBe(15);
    expect(sleep.due(1, undefined, 15)).toBe(true);
    expect(sleep.sleeps(1, 14, 13)).toBe(false);
    expect(sleep.sleeps(1, 15, 13)).toBe(false);
    expect(sleep.sleeps(1, 15, 13, true)).toBe(true);
    expect(sleep.sleeps(1, 16, 13)).toBe(true);
});

test('With an end three ticks away the blow comes at once', () => {
    const sleep = new Sleepers();
    sleep.blow(1, 10);
    sleep.up(1, 12);
    expect(sleep.due(1, undefined, 12)).toBe(true);
    sleep.blow(1, 12);
    expect(sleep.until(1)).toBe(15);
    expect(sleep.nextBlow(1)).toBe(17);
});

test('A helper login waits for a held claim for a bounded time, and no other error', async () => {
    const held = 'fleet account claim held by swarm (yewfirst by pid 1 since 2026-01-01T00:00:00.000Z; logout confirmed)';
    let at = 0, tries = 0, stop = false;
    const io = { stopped: () => stop, waitMs: 5000, now: () => at, sleep: async (ms: number) => { at += ms; } };
    const failing = (times: number, error = held) => async () => { if (++tries <= times) throw Error(error); return 'in'; };
    expect(await openWhenFree(failing(3), io)).toBe('in');
    expect([tries, at]).toEqual([4, 3000]);
    tries = at = 0;
    await expect(openWhenFree(failing(99), io)).rejects.toThrow(held);
    expect([tries, at]).toEqual([6, 5000]);
    tries = at = 0;
    await expect(openWhenFree(failing(99, 'the account is dead'), io)).rejects.toThrow('dead');
    stop = true;
    await expect(openWhenFree(failing(99), io)).rejects.toThrow(held);
    expect([tries, at]).toEqual([2, 0]);
});

test('The stop of one helper sends him home and does not end the run', async () => {
    const calls: string[] = [], s = { name: 'guard' } as never;
    const ends = helperEnds({ lost: () => { calls.push('lost'); }, home: async () => { calls.push('home'); }, over: () => false, log: line => { calls.push(line); } });
    await ends.onStop(s, 'stand: 25 ticks');
    await ends.onSessionEnd(s, 'disconnected');
    expect(calls).toEqual(['WARN helper guard stops: stand: 25 ticks', 'lost', 'home', 'HELPER_END disconnected', 'lost']);
});

test('The crew goes on without a helper whose session is over', () => {
    const crewOf = [0, 1, 2, 3].map(i => ({ name: `h${i}` })) as never[];
    const crew = new KnockoutCrew(MENAPHITE_DEN, crewOf, [0, 1, 2, 3]);
    crew.lose(crewOf[0]!);
    for (const i of [0, 1, 2, 3]) crew.join(i);
    expect([0, 1, 2, 3].map(i => crew.worker(i))).toEqual([3, 1, 2, 3]);
    expect(crew.left).toBe(3);
    // One who did not log in at all leaves a crew of three, and the job of the fourth goes to the last one.
    expect(new KnockoutCrew(MENAPHITE_DEN, crewOf.slice(1)).worker(3)).toBe(2);
});

test('The supplier does not ask in the same ticks as the thief again and again', () => {
    expect(supplierAsks(-Infinity)).toBe(false);
    const asks = Array.from({ length: 20 }, (_, t) => t).filter(supplierAsks);
    for (const first of [0, 1, 2, 3]) {
        const both = asks.filter(t => t >= first && (t - first) % 4 === 0);
        expect(both.length).toBe(1);
    }
    expect(asks[0]).toBe(0);
});

test('The thief robs a thug who sleeps under the inner curtain, and none behind it', () => {
    expect(inPocketReach(MENAPHITE_DEN, MENAPHITE_DEN.inner!)).toBe(true);
    expect(inPocketReach(MENAPHITE_DEN, { x: 3350, z: 2951 })).toBe(false);
    expect(inPocketReach(MENAPHITE_DEN, MENAPHITE_DEN.curtain)).toBe(false);
    expect(inPocketReach(BANDIT_DEN, BANDIT_DEN.curtain)).toBe(false);
    expect(inPocketReach(BANDIT_DEN, BANDIT_DEN.within)).toBe(true);
});

test('The curtain stays open for a thief who follows a villager into the house', () => {
    let tick = () => {}, me = { worldX: 3352, worldZ: 2960 };
    const crew = { den: MENAPHITE_DEN, guest: false };
    const stop = keepWayOut({ onTick: (cb: () => void) => { tick = cb; return () => {}; }, sdk: { getState: () => ({ player: me }) } } as never, crew);
    tick();
    expect(crew.guest).toBe(false);
    me = { worldX: 3351, worldZ: 2956 };
    tick();
    expect(crew.guest).toBe(true);
    stop();
    expect(crew.guest).toBe(false);
});
