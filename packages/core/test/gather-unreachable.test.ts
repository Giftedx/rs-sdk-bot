import { expect, test } from 'bun:test';
import { doorThresholdStep, emptyKillSpawns, farFromNear, gatherItems, NEAR_BLOCKED, MINE_SOURCES, nextMineSite, noRouteLast, talkToWalking } from '../src/gather';
import type { Session } from '../src/inprocess';
import { attachOwnKillLootGuard } from '../src/loot';

const COINS = 995, BONES = 526;

function spawnSession(reply: { success: boolean; reason?: string; message?: string }) {
    let tick = 0, pickups = 0, at = { x: 3226, z: 3506 };
    const session = {
        sdk: {
            getState: () => ({
                inventory: [],
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: [{ id: COINS, x: at.x, z: at.z, distance: 1, reachable: true }],
                nearbyLocs: [],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: { pickupItem: async () => { pickups++; return reply; } },
    } as unknown as Session;
    const walks: { x: number; z: number }[] = [];
    const walk = async (to: { x: number; z: number }) => { walks.push(to); at = { x: to.x, z: to.z }; return { ok: true }; };
    return { session, walk, counts: () => ({ pickups, walks }) };
}

test('a snape grass trip takes the northern pair on the way back instead of waiting for two respawns', async () => {
    for (const blocked of [false, true]) {
        const { session, walk } = spawnSession({ success: true });
        const inv: { id: number; count: number }[] = [];
        const spots = [{x:2917,z:3274},{x:2907,z:3295},{x:2906,z:3297}];
        const state = session.sdk.getState.bind(session.sdk);
        session.sdk.getState = (() => {
            const { player } = state()!;
            const groundItems = spots.map(p => ({...p,id:231,reachable:true,
                distance: Math.max(Math.abs(p.x-player!.worldX),Math.abs(p.z-player!.worldZ))})).filter(i => i.distance <= 10);
            return { ...state(), player, inventory: inv, groundItems };
        }) as any;
        session.bot.pickupItem = (async (p: {x:number}) => {
            spots.splice(spots.findIndex(t=>t.x===p.x),1);
            inv.push({ id:231, count:1 });
            return {success:true};
        }) as any;
        const visits:number[]=[];
        const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
            [{id:231,count:3,how:'spawn'}],async to=>{
                visits.push(to.x);
                if(blocked && to.x!==2917) return {ok:false,detail:'blocked'};
                if(blocked && visits.length>1) spots.push({x:2917,z:3274},{x:2917,z:3274});
                return walk(to);
            });
        expect(why).toBeNull();
        expect(visits).toEqual(blocked?[2917,2907,2917]:[2917,2907]);
        expect(inv).toHaveLength(3);
        expect(session.tick()).toBeLessThan(6);
    }
});

test('a wheat click without grain moves to another stalk before the next harvest', async () => {
    const {session,walk}=spawnSession({success:true});
    const state=session.sdk.getState.bind(session.sdk);
    const inv:{id:number;count:number}[]=[];
    const clicked:number[]=[];
    session.sdk.getState=(()=>({...state(),inventory:inv,nearbyLocs:[1,2,3].map(distance=>({
        distance,x:2639+distance,z:3342,id:313,reachable:distance!==1,optionsWithIndex:[{text:'Pick',opIndex:1}],
    }))})) as any;
    session.sdk.sendInteractLoc=(async (x:number)=>{
        clicked.push(x);
        if(x===2642) inv.push({id:1947,count:1});
        return {success:true};
    }) as any;
    const why=await gatherItems(session,{} as Parameters<typeof gatherItems>[1],[{id:1947,count:1,how:'pick'}],walk);
    expect(why).toBeNull();
    expect(clicked).toEqual([2641,2642]);
    expect(session.tick()).toBeLessThan(6);
});

test('a moving Flower Girl is acquired again only while the dialogue and purchase are absent', async () => {
    for (const mode of ['walk','late','paid','stuck','gone']) {
        const {session,walk}=spawnSession({success:true});
        const state=session.sdk.getState.bind(session.sdk);
        const inv=[{id:995,count:15}];
        const seen:number[]=[];
        let open=false;
        session.sdk.getState=(()=>({...state(),inventory:inv,nearbyNpcs:[
            {id:1378,index:mode==='gone' && seen.length ? 2 : 1,x:2514+seen.length,z:3866,distance:2,reachable:true},
        ]})) as any;
        session.sdk.getDialog=(()=>({isOpen:open,options:[{text:'Yes, please.'}]})) as any;
        session.bot.talkTo=(async (n:any)=>{
            seen.push(n.x);
            if(mode==='paid') inv.push({id:2472,count:1});
            open=mode==='late'||(mode==='walk'&&seen.length===2);
            return {success:mode==='walk'&&open,message:'Dialog did not open'};
        }) as any;
        session.sdk.clickDialogByText=(async ()=>{inv.push({id:2472,count:1});open=false;}) as any;
        const why=await gatherItems(session,{} as Parameters<typeof gatherItems>[1],[{id:2472,count:1,how:'npc'}],walk);
        expect(seen).toEqual(mode==='walk'?[2514,2515]:mode==='stuck'?[2514,2515,2516]:[2514]);
        if(mode==='stuck'||mode==='gone') expect(why).toContain('did not talk');
        else { expect(why).toBeNull(); expect(inv.length).toBe(2); }
    }
});

test('a mined-out coal pocket requests a settled wait only after confirmed ore', async () => {
    const {session, walk} = spawnSession({success:true});
    const state = session.sdk.getState.bind(session.sdk);
    const inv = [{id:1265,slot:0,count:1}];
    session.sdk.getSkill = (() => ({level:70})) as any;
    session.sdk.getState = (() => ({...state(), inventory:inv, nearbyLocs: inv.length === 1 ?
        [{id:2096,x:2910,z:3366,distance:1,optionsWithIndex:[{text:'Mine',opIndex:1}]}] : []})) as any;
    session.bot.interactLoc = (async () => {inv.push({id:453,slot:1,count:1});return {success:true};}) as any;
    const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{id:453,count:2,how:'mine'}], walk, {offlineRespawn:true});
    expect(why).toMatch(/coal depleted held=1 wait_offline=\d+/);
    expect(session.tick()).toBeLessThan(5);
});

test('bare mithril and adamantite rocks end the gather at once, for they outlast any wait there', async () => {
    for (const [id, at] of [[449, { x: 3042, z: 9772 }], [447, { x: 3035, z: 9771 }]] as const) {
        const { session, walk } = spawnSession({ success: true });
        const state = session.sdk.getState.bind(session.sdk);
        session.sdk.getSkill = (() => ({ level: 70 })) as any;
        session.sdk.getState = (() => ({ ...state(), inventory: [{ id: 1265, slot: 0, count: 1 }], nearbyLocs: [] })) as any;
        const inside = async (to: { x: number; z: number }) => Math.max(Math.abs(to.x - at.x), Math.abs(to.z - at.z)) > 14
            ? { ok: false, reason: 'outside' } : walk(to);
        const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id, count: 1, how: 'mine' }], inside as typeof walk);
        expect(why).toContain('gathered 0 of 1');
        expect(session.tick()).toBeLessThan(5);
    }
});

test('a coal site that runs bare sends the live gather to the next site on the way, not to a wait offline', async () => {
    // HaggisIron's Elemental Workshop sweep: from the Varrock east bank toward the workshop, 4 coal; the Barbarian
    // Village rocks gave 2 and went bare ("coal depleted held=2 wait_offline=102").
    const { session } = spawnSession({ success: true });
    const state = session.sdk.getState.bind(session.sdk);
    const inv = [{ id: 1265, slot: 0, count: 1 }];
    let at = { x: 3252, z: 3420 };
    const bareRocks = new Set(['3087,3431', '3087,3432']);
    const rocks = MINE_SOURCES[453]!.tiles;
    session.sdk.getSkill = (() => ({ level: 99 })) as any;
    session.sdk.getState = (() => ({
        ...state(), inventory: inv, player: { worldX: at.x, worldZ: at.z, level: 0 },
        nearbyLocs: rocks.filter(r => !bareRocks.has(`${r.x},${r.z}`) && Math.max(Math.abs(r.x - at.x), Math.abs(r.z - at.z)) <= 15)
            .map(r => ({ id: 2096, x: r.x, z: r.z, distance: Math.max(Math.abs(r.x - at.x), Math.abs(r.z - at.z)), optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] })),
    })) as any;
    session.bot.interactLoc = (async (rock: { x: number; z: number }) => {
        bareRocks.add(`${rock.x},${rock.z}`);
        inv.push({ id: 453, slot: inv.length, count: 1 });
        return { success: true };
    }) as any;
    const walks: { x: number; z: number }[] = [];
    const walk = async (to: { x: number; z: number }) => { walks.push(to); at = { x: to.x, z: to.z }; return { ok: true }; };
    const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 453, count: 4, how: 'mine' }], walk,
        { offlineRespawn: true, destination: { x: 2715, z: 3481, level: 0 } });
    expect(why).toBeNull();
    expect(inv.filter(i => i.id === 453)).toHaveLength(4);
    // Barbarian Village first (the tour's tie with the west Falador rocks breaks nearest first), then the west Falador
    // rocks, which add no walk on the way to the workshop.
    expect(walks.map(w => Math.max(Math.abs(w.x - 3089), Math.abs(w.z - 3433)) <= 5)).toEqual([true, false]);
    expect(Math.max(Math.abs(walks[1]!.x - 2909), Math.abs(walks[1]!.z - 3364)) <= 5).toBe(true);
    // Every site in reach bare: the confirmed ore settles the respawn offline.
    const tile = { x: 3089, z: 3433, level: 0 };
    expect(nextMineSite([{ x: 2590, z: 3476, level: 0 }], tile, [], t => Math.max(Math.abs(t.x - 2715), Math.abs(t.z - 3481)))).toBeNull();
    expect(nextMineSite([{ x: 2909, z: 3363, level: 0 }, { x: 3087, z: 3432, level: 0 }], tile, [], null)?.site).toEqual({ x: 2909, z: 3363, level: 0 });
});

test('a depleted repeat spawn requests an offline wait only after a confirmed pickup', async () => {
    for (const stocked of [false, true]) {
        const { session, walk } = spawnSession({ success: true });
        const state = session.sdk.getState.bind(session.sdk);
        let held = 0;
        session.sdk.getState = (() => {
            const s = state()!;
            return { ...s, inventory: held ? [{ id: COINS, count: held }] : [], groundItems: stocked || !held ? s.groundItems : [] };
        }) as typeof session.sdk.getState;
        session.bot.pickupItem = async () => { held++; return { success: true, message: 'picked up' }; };
        const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
            [{ id: COINS, count: 2, how: 'spawn' }], walk, { offlineRespawn: true });
        expect(held).toBe(stocked ? 2 : 1);
        if (stocked) expect(result).toBeNull();
        else expect(result).toContain('wait_offline=102');
    }
});

test('a window arriving during a same-tile pickup allows an immediate guarded retry after it closes', async () => {
    for (const delayedGain of [false, true]) {
        const { session, walk } = spawnSession({ success: false });
        const state = session.sdk.getState.bind(session.sdk);
        let sent = 0, closed = 0, held = 0;
        session.sdk.getState = (() => {
            const s = state()!;
            return { ...s, groundItems: s.groundItems.map(i => ({ ...i, distance: 0 })), inventory: held ? [{ id: COINS, count: held }] : [],
                interface: { isOpen: sent === 1 && session.tick() >= 1 && !closed } };
        }) as typeof session.sdk.getState;
        session.bot.dismissBlockingUI = async () => {
            if (session.sdk.getState()!.interface?.isOpen) {
                closed++;
                if (delayedGain) held++;
            }
        };
        session.sdk.sendPickup = async () => {
            if (++sent === 2) held++;
            return { success: true, message: 'sent' };
        };
        session.bot.pickupItem = async () => { throw Error('long pickup wait'); };
        const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
            [{ id: COINS, count: 1, how: 'spawn' }], walk, { offlineRespawn: true });
        expect(result).toBeNull();
        expect([closed, sent, held, session.tick()]).toEqual([1, delayedGain ? 1 : 2, 1, 1]);
    }
});

test('same-tile pickups respect service windows and require a confirmed gain within bounded attempts', async () => {
    for (const service of [true, false]) {
        const { session, walk } = spawnSession({ success: false });
        const state = session.sdk.getState.bind(session.sdk);
        let sent = 0;
        session.sdk.getState = (() => {
            const s = state()!;
            return { ...s, groundItems: s.groundItems.map(i => ({ ...i, distance: 0 })),
                bank: { isOpen: service }, inventory: sent === 2 ? [{ id: COINS, count: 1 }] : [] };
        }) as typeof session.sdk.getState;
        session.bot.dismissBlockingUI = async () => { expect(service).toBe(false); };
        session.sdk.sendPickup = async () => { sent++; return { success: true, message: 'sent' }; };
        const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
            [{ id: COINS, count: 1, how: 'spawn' }], walk, { offlineRespawn: true });
        if (service) expect(result).toContain('service window');
        else expect(result).toBeNull();
        expect([sent, session.tick()]).toEqual(service ? [0, 0] : [2, 4]);
    }
});

test('a pickup timeout consumes no second inventory wait', async () => {
    const { session, walk } = spawnSession({ success: false });
    const state = session.sdk.getState.bind(session.sdk);
    let attempts = 0;
    session.sdk.getState = (() => ({ ...state(), inventory: attempts > 1 ? [{ id: COINS, count: 1 }] : [] })) as typeof session.sdk.getState;
    session.bot.pickupItem = async () => ++attempts === 1
        ? { success: false, reason: 'timeout', message: 'Timed out waiting for pickup' }
        : { success: true, message: 'picked up' };
    const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
        [{ id: COINS, count: 1, how: 'spawn' }], walk);
    expect(result).toBeNull();
    expect([attempts, session.tick()]).toEqual([2, 0]);
});

function killSession() {
    let tick = 0, attacks = 0, at = { x: 3198, z: 3355 };
    const session = {
        sdk: {
            getState: () => ({
                inventory: [],
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: [],
                nearbyLocs: [],
                nearbyNpcs: [{ id: 41, index: 1, name: 'Chicken', x: at.x, z: at.z, distance: 2, inCombat: false, reachable: false }],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: { attack: async () => { attacks++; return { success: true }; } },
    } as unknown as Session;
    const walks: { x: number; z: number }[] = [];
    const walk = async (to: { x: number; z: number }) => { walks.push(to); at = { x: to.x, z: to.z }; return { ok: true }; };
    return { session, walk, counts: () => ({ attacks, walks, tick }) };
}

const near = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= 20;

test('an unreachable ground spawn leaves its cluster on the first cant_reach reply', async () => {
    const f = spawnSession({ success: false, reason: 'cant_reach', message: 'Cannot reach Coins: no route' });
    const result = await gatherItems(f.session, {} as Parameters<typeof gatherItems>[1], [{ id: COINS, count: 100, how: 'spawn' }], f.walk);
    expect(result).toContain('gathered 0 of 100 item 995 (spawn)');
    const { pickups, walks } = f.counts();
    expect(walks.length).toBeGreaterThan(1);
    expect(walks.length).toBeLessThanOrEqual(6);
    expect(pickups).toBe(walks.length);
    walks.forEach((w, i) => walks.slice(0, i).forEach(v => expect(near(w, v)).toBe(false)));
});

test('a window that cancels an accepted kill input is handled on arrival without waiting out combat', async () => {
    for (const service of [false, true]) {
        const {session, walk} = killSession();
        const state = session.sdk.getState.bind(session.sdk);
        let attacks = 0, closed = 0;
        session.sdk.getState = (() => {
            const st = state()!;
            const blocked = attacks === 1 && session.tick() >= 1 && !closed;
            return { ...st, modalOpen: blocked, bank: { isOpen: service && blocked },
                nearbyNpcs: attacks >= 2 ? [] : st.nearbyNpcs.map(n => ({ ...n, reachable: true })),
                inventory: attacks >= 2 ? [{ id: BONES, count: 1, name: 'Bones', slot: 0 }] : [] };
        }) as any;
        session.bot.attack = (async () => { attacks++; return { success: true }; }) as any;
        session.bot.dismissBlockingUI = async () => { closed++; };
        const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: BONES, count: 1, how: 'kill' }], walk);
        expect(result).toBe(service ? 'service window blocks kill gather' : null);
        expect([attacks, closed]).toEqual(service ? [1, 0] : [2, 1]);
        expect(session.tick()).toBeLessThan(6);
    }
});

test('a kill source whose matching NPCs are all unreachable skips the cluster without idling', async () => {
    const f = killSession();
    const result = await gatherItems(f.session, {} as Parameters<typeof gatherItems>[1], [{ id: BONES, count: 25, how: 'kill' }], f.walk);
    expect(result).toContain('gathered 0 of 25 item 526 (kill)');
    const { attacks, walks, tick } = f.counts();
    expect(attacks).toBe(0);
    expect(walks.length).toBeGreaterThan(1);
    expect(walks.length).toBeLessThanOrEqual(6);
    expect(tick).toBeLessThan(10);
    walks.forEach((w, i) => walks.slice(0, i).forEach(v => expect(near(w, v)).toBe(false)));
});

test('gatherItems climbs down from an upstairs shop before walking to ground chop sources and identifies grimy herbs', async () => {
    let level = 1, ticks = 0;
    const inv: { id: number; name: string; count: number; slot: number }[] = [
        { id: 1351, name: 'Bronze axe', count: 1, slot: 0 },
        { id: 207, name: 'Herb', count: 1, slot: 1 },
    ];
    let climbCalls = 0;
    const walks: { x: number; z: number; level: number }[] = [];
    const session = {
        sdk: {
            getState: () => ({
                inventory: inv,
                player: { worldX: 2595, worldZ: 3087, level },
                groundItems: [],
                nearbyLocs: [
                    ...(level > 0
                        ? [{ id: 1739, name: 'Staircase', x: 2590, z: 3088, distance: 2, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Climb-down' }] }]
                        : [{ id: 1307, name: 'Maple tree', x: 2733, z: 3499, distance: 1, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Chop down' }] }]),
                ],
                skills: [{ name: 'Woodcutting', level: 50, baseLevel: 50 }],
            }),
            getEquipment: () => [],
            getSkill: (n: string) => ({ level: n === 'Woodcutting' ? 50 : 25, baseLevel: n === 'Woodcutting' ? 50 : 25 }),
            getDialog: () => ({ isOpen: false }),
            sendUseItem: async (slot: number) => {
                const idx = inv.findIndex(r => r.slot === slot);
                if (idx >= 0 && inv[idx]!.id === 207) inv[idx] = { id: 257, name: 'Ranarr weed', count: 1, slot };
                return { success: true };
            },
        },
        tick: () => ticks,
        onTick: (fn: () => void) => { const t = setInterval(() => { ticks++; fn(); }, 1); return () => clearInterval(t); },
        bot: {
            interactLoc: async (_loc: any, op: RegExp) => {
                if (op.test('Climb-down')) { climbCalls++; level = 0; }
                else inv.push({ id: 1517, name: 'Maple logs', count: 1, slot: inv.length });
                return { success: true };
            },
        },
    } as unknown as Session;
    const result = await gatherItems(
        session,
        {} as Parameters<typeof gatherItems>[1],
        [{ id: 1517, count: 1, how: 'chop' }, { id: 257, count: 1, how: 'identify' }],
        async (to) => { walks.push(to); return { ok: true }; },
    );
    expect(result).toBeNull();
    expect(climbCalls).toBe(1);
    expect(walks.length).toBeGreaterThanOrEqual(1);
    expect(inv.some(i => i.id === 1517)).toBe(true);
    expect(inv.some(i => i.id === 257)).toBe(true);
});

test('a kill gather upstairs with no way down in view walks to a ground source', async () => {
    // Route chain 50066689913 seed 8: the pineapple chunks combine at Heckel Funch (Grand Tree, 2489,3488,1), then the
    // raw chicken kill found no source on floor 1 and failed with no walk.
    let ticks = 0;
    const session = {
        sdk: {
            getState: () => ({ inventory: [], player: { worldX: 2489, worldZ: 3488, level: 1 }, groundItems: [], nearbyLocs: [], nearbyNpcs: [] }),
            getEquipment: () => [],
            getSkill: () => ({ level: 50, baseLevel: 50 }),
        },
        tick: () => ticks,
        onTick: (fn: () => void) => { const t = setInterval(() => { ticks++; fn(); }, 1); return () => clearInterval(t); },
        bot: {},
    } as unknown as Session;
    const walks: { x: number; z: number; level: number }[] = [];
    const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 2138, count: 5, how: 'kill' }],
        async to => { walks.push(to); return { ok: false, detail: 'stop' }; });
    expect(result).toContain('gathered 0 of 5 item 2138 (kill)');
    expect(walks.length).toBeGreaterThan(0);
    expect(walks.every(w => w.level === 0)).toBe(true);
});

test('a kill gather leaves an empty pen for the next one instead of waiting at each of its spawns', async () => {
    let ticks = 0, at = { x: 3204, z: 3277, level: 0 };
    const session = {
        sdk: {
            getState: () => ({ inventory: [], player: { worldX: at.x, worldZ: at.z, level: 0 }, groundItems: [], nearbyLocs: [], nearbyNpcs: [] }),
            getEquipment: () => [],
            getSkill: () => ({ level: 50, baseLevel: 50 }),
        },
        tick: () => ticks,
        onTick: (fn: () => void) => { const t = setInterval(() => { ticks++; fn(); }, 1); return () => clearInterval(t); },
        bot: {},
    } as unknown as Session;
    const walks: { x: number; z: number }[] = [];
    await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 314, count: 14, how: 'kill' }],
        async to => { walks.push(to); at = { ...to }; return { ok: true }; });
    // The pen of the first walk is 40 tiles west of the second one: a walk of 20 ticks, against 30 at each spawn.
    const [first, second] = walks;
    expect(first!.x).toBeLessThan(3195);
    expect(Math.abs(second!.x - first!.x)).toBeGreaterThan(15);
});

test('the spawns of an empty pen stay when no other place is near', () => {
    const t = (x: number) => ({ x, z: 3277, level: 0 });
    const here = t(3185), pen = [t(3187), t(3191)];
    expect(emptyKillSpawns([...pen, t(3225)], here)).toEqual(pen);
    expect(emptyKillSpawns(pen, here)).toEqual([]);
    // 2 waits of 30 ticks against a walk of 157 ticks.
    expect(emptyKillSpawns([...pen, t(3500)], here)).toEqual([]);
});

test('kill gather with active OwnKillLootGuard skips pre-existing unowned drops and kills for own drop', async () => {
    const RAW_CHICKEN = 2138;
    const CHICKEN_TILE = { x: 3235, z: 3298 };
    let tick = 100;
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const ground: { id: number; x: number; z: number; distance: number; reachable: boolean }[] = [
        { id: RAW_CHICKEN, x: 3231, z: 3300, distance: 2, reachable: true },
    ];
    let npcAlive = true;
    let npcHp = 3;
    const pickupCalls: { x: number; z: number; id: number }[] = [];
    let attacks = 0;
    const listeners = new Set<() => void>();
    let endResolve!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { endResolve = r; });

    const client: any = {
        executeBotAction(action: any) {
            if (action?.type === 'pickupItem') {
                pickupCalls.push({ x: action.x, z: action.z, id: action.itemId });
                inv.push({ id: action.itemId, name: 'Raw chicken', count: 1, slot: inv.length });
                const idx = ground.findIndex(g => g.id === action.itemId && g.x === action.x && g.z === action.z);
                if (idx >= 0) ground.splice(idx, 1);
            }
            return { success: true, phase: 'dispatch' };
        },
    };
    const stFn = () => ({
        tick,
        inventory: inv,
        player: { name: 'Tester', worldX: CHICKEN_TILE.x, worldZ: CHICKEN_TILE.z, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
        groundItems: ground,
        nearbyLocs: [],
        nearbyPlayers: [],
        nearbyNpcs: npcAlive ? [{ id: 41, index: 1, name: 'Chicken', x: CHICKEN_TILE.x, z: CHICKEN_TILE.z, distance: 1, inCombat: false, reachable: true, hp: npcHp }] : [],
        skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }],
    });
    const session = {
        sdk: {
            getState: stFn,
            getEquipment: () => [],
            getSkill: () => ({ level: 99, baseLevel: 99 }),
        },
        client,
        direct: (a: any) => Promise.resolve(client.executeBotAction(a)),
        ended,
        tick: () => tick,
        onTick: (fn: () => void) => {
            const timer = setInterval(() => { tick++; listeners.forEach(cb => cb()); fn(); }, 1);
            return () => clearInterval(timer);
        },
        bot: {
            attack: async (npc: any) => {
                attacks++;
                const r = client.executeBotAction({ type: 'interactNpc', npcIndex: npc.index, optionIndex: 2, reason: 'SDK' });
                if (r?.success !== false) {
                    npcHp = 0;
                    tick++;
                    listeners.forEach(cb => cb());
                    npcAlive = false;
                    ground.push({ id: RAW_CHICKEN, x: CHICKEN_TILE.x, z: CHICKEN_TILE.z, distance: 1, reachable: true });
                }
                return { success: true };
            },
            pickupItem: async (item: any) => client.executeBotAction({ type: 'pickupItem', x: item.x, z: item.z, itemId: item.id, reason: 'SDK' }),
        },
    } as unknown as Session;
    // Register tick listener helper before attachOwnKillLootGuard
    const origOnTick = session.onTick;
    session.onTick = (cb: () => void) => {
        if (listeners.size === 0) {
            const stopTimer = origOnTick(() => {});
            void ended.then(stopTimer, stopTimer);
        }
        listeners.add(cb);
        return () => listeners.delete(cb);
    };
    const guardHandle = attachOwnKillLootGuard(session, { log: () => {} });
    try {
        const result = await gatherItems(
            session,
            {} as Parameters<typeof gatherItems>[1],
            [{ id: RAW_CHICKEN, count: 1, how: 'kill' }],
            async () => ({ ok: true }),
        );
        expect(result).toBeNull();
        expect(attacks).toBe(1);
        expect(pickupCalls).toEqual([{ x: CHICKEN_TILE.x, z: CHICKEN_TILE.z, id: RAW_CHICKEN }]);
        expect(inv.some(i => i.id === RAW_CHICKEN)).toBe(true);
    } finally {
        guardHandle.stop();
        endResolve({ reason: 'done' });
    }
});

test('a confirmed Chaos druid drop closes only the matching ranarr search window', async () => {
    for (const mode of ['fresh', 'old', 'elsewhere', 'late', 'herb', 'plane', 'render', 'pile'] as const) {
        let tick = 0, picked = false;
        const attacks: number[] = [];
        const druid = { id: 181, index: 12, name: 'Chaos druid', x: 2936, z: 9850, distance: 1, inCombat: false, reachable: true };
        const bones = { id: 526, x: druid.x, z: druid.z + Number(mode === 'elsewhere'), distance: 1 };
        const state = () => ({
            tick, player: { worldX: 2936, worldZ: 9851, level: Number(tick > 0 && mode === 'plane') },
            inventory: picked ? [{ id: 207, count: 1, slot: 0 }] : [],
            nearbyLocs: [], skills: [{ name: 'Hitpoints', level: 70, baseLevel: 74 }],
            groundItems: [
                ...(mode === 'pile' ? [bones] : []),
                ...(mode === 'old' || tick >= (mode === 'late' ? 2 : 1) ? [{ ...bones, reachable: tick > 0 }] : []),
                ...(!picked && ((mode === 'herb' && tick >= 1) || attacks.length === 2) ? [{ ...bones, id: 207 }] : []),
            ],
            nearbyNpcs: [{ ...druid, tileX: druid.x + Number(mode === 'render'), tileZ: druid.z, index: tick === 0 ? 12 : 13 }],
        });
        const session = {
            sdk: { getState: state, getEquipment: () => [], getSkill: () => ({ level: 70, baseLevel: 74 }) },
            tick: () => tick,
            onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
            bot: {
                attack: async () => { attacks.push(tick); return { success: true }; },
                pickupItem: async (item: { id: number }) => { expect(item.id).toBe(207); picked = true; return { success: true }; },
            },
        } as unknown as Session;
        const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
            [{ id: 207, count: 1, how: 'kill' }], async () => ({ ok: true }));
        expect(result).toBeNull();
        expect(attacks).toEqual(mode === 'herb' ? [0] : [0, mode === 'fresh' || mode === 'pile' ? 1 : mode === 'late' ? 2 : 4]);
    }
});

test('a ranarr kill near Ardougne picks the tower lock, fights inside and leaves by the door', async () => {
    let tick = 0, x = 2690, z = 3278, picks = 0, killed = false, held = false;
    const messages: { text: string; tick: number; observationId: number }[] = [], walks: number[] = [], ops: number[] = [];
    const state = () => ({
        tick, player: { worldX: x, worldZ: z, level: 0 }, gameMessages: messages,
        inventory: held ? [{ id: 207, count: 1, slot: 0 }] : [],
        skills: [{ name: 'Thieving', level: 99, baseLevel: 99 }, { name: 'Hitpoints', level: 99, baseLevel: 99 }],
        nearbyLocs: Math.abs(x - 2565) < 10 ? [{ id: 2554, name: 'Door', x: 2565, z: 3356, distance: 1,
            optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Pick Lock', opIndex: 2 }] }] : [],
        groundItems: killed && !held ? [{ id: 207, x: 2561, z: 3355, distance: 1, reachable: true }] : [],
        nearbyNpcs: !killed && x <= 2564 ? [{ id: 181, index: 5, name: 'Chaos druid', x: 2561, z: 3355, distance: Math.abs(x - 2561), inCombat: false, reachable: true }] : [],
    });
    const session = {
        sdk: { getState: state, getEquipment: () => [], getSkill: () => ({ level: 99, baseLevel: 99 }),
            sendInteractLoc: async (_x: number, _z: number, _id: number, op: number) => {
                ops.push(op);
                if (op === 1) { x = 2565; return; }
                if (++picks < 3) messages.push({ text: 'You fail to pick the lock.', tick, observationId: picks });
                else x = 2564;
            } },
        tick: () => tick, direct: async (a: { x: number; z: number }) => { x = a.x; z = a.z; return { success: true }; },
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        // The SDK attack of a target more than 2 tiles away opens the doors beside its path.
        bot: { attack: async () => { expect(Math.abs(x - 2561)).toBeLessThanOrEqual(2); killed = true; return { success: true }; }, pickupItem: async () => { held = true; return { success: true }; } },
    } as unknown as Session;
    const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 207, count: 1, how: 'kill' }],
        async to => { walks.push(to.x); x = to.x; z = to.z; return { ok: true }; }, { destination: { x: 2612, z: 3285, level: 0 } });
    expect(result).toBeNull();
    expect(walks).toEqual([2566]);
    expect(ops).toEqual([2, 2, 2, 1]);
    expect(x).toBe(2565);
});

test('a level-up window at zero target HP waits for the delayed beef before engaging another cow', async () => {
    const pos = { x: 3030, z: 3311 };
    let tick = 0, dialog = false, attacks = 0, picked = false;
    const cow = { id: 81, index: 12, name: 'Cow', ...pos, distance: 1, inCombat: false, reachable: true };
    const state = () => ({
        tick, dialog: { isOpen: dialog }, player: { worldX: pos.x, worldZ: pos.z, level: 0 },
        inventory: picked ? [{ id: 2132, count: 1, slot: 0 }] : [],
        groundItems: tick >= 3 && !picked ? [{ id: 2132, ...pos, distance: 1, reachable: true }] : [],
        nearbyLocs: [], skills: [{ name: 'Hitpoints', level: 70, baseLevel: 74 }],
        nearbyNpcs: [...(tick < 3 ? [{ ...cow, hp: attacks ? 0 : 8, inCombat: attacks > 0 }] : []),
            { ...cow, index: 13, distance: 2, hp: 8 }],
    });
    const session = {
        sdk: { getState: state, getEquipment: () => [], getSkill: () => ({ level: 70, baseLevel: 74 }) },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: {
            attack: async () => { if (++attacks > 1) throw Error('second cow before drop'); dialog = true; return { success: true }; },
            dismissBlockingUI: async () => { dialog = false; tick++; },
            pickupItem: async () => { picked = true; return { success: true }; },
        },
    } as unknown as Session;
    const result = await gatherItems(session, {} as Parameters<typeof gatherItems>[1],
        [{ id: 2132, count: 1, how: 'kill' }], async () => ({ ok: true }));
    expect(result).toBeNull();
    expect(attacks).toBe(1);
    expect(picked).toBe(true);
    expect(tick).toBe(3);
});

test('kill gather backs off immediately when bot.pickupItem returns a message-only OwnKillLootGuard block', async () => {
    const RAW_CHICKEN = 2138;
    const CHICKEN_TILE = { x: 3235, z: 3298 };
    let tick = 100;
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const ground: { id: number; x: number; z: number; distance: number; reachable: boolean }[] = [
        { id: RAW_CHICKEN, x: 3231, z: 3300, distance: 2, reachable: true },
    ];
    let npcAlive = true;
    const blockedAttempts: { x: number; z: number }[] = [];
    let attacks = 0;
    const session = {
        sdk: {
            getState: () => ({
                tick,
                inventory: inv,
                player: { worldX: CHICKEN_TILE.x, worldZ: CHICKEN_TILE.z, level: 0 },
                groundItems: ground,
                nearbyLocs: [],
                nearbyNpcs: npcAlive ? [{ id: 41, index: 1, name: 'Chicken', x: CHICKEN_TILE.x, z: CHICKEN_TILE.z, distance: 1, inCombat: false, reachable: true }] : [],
                skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 99, baseLevel: 99 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: {
            attack: async () => {
                attacks++;
                npcAlive = false;
                ground.push({ id: RAW_CHICKEN, x: CHICKEN_TILE.x, z: CHICKEN_TILE.z, distance: 1, reachable: true });
                return { success: true };
            },
            pickupItem: async (item: any) => {
                if (item.x === 3231 && item.z === 3300) {
                    blockedAttempts.push({ x: item.x, z: item.z });
                    return { success: false, message: 'OwnKillLootGuard blocked non-own-kill ground item 2138 at 3231,3300,0' };
                }
                inv.push({ id: item.id, name: 'Raw chicken', count: 1, slot: inv.length });
                return { success: true };
            },
        },
    } as unknown as Session;
    const result = await gatherItems(
        session,
        {} as Parameters<typeof gatherItems>[1],
        [{ id: RAW_CHICKEN, count: 1, how: 'kill' }],
        async () => ({ ok: true }),
    );
    expect(result).toBeNull();
    expect(blockedAttempts).toHaveLength(1);
    expect(attacks).toBe(1);
    expect(tick).toBeLessThan(120);
});

test('a spawn the walk found no route to is tried last by the next gather in the session', async () => {
    const f = spawnSession({ success: false, reason: 'cant_reach', message: 'Cannot reach Coins: no route' });
    let noRouteTile: string | undefined;
    const walks: string[][] = [[], []];
    let call = 0;
    const walk = async (to: { x: number; z: number; level: number }) => {
        const key = `${to.x},${to.z},${to.level}`;
        walks[call]!.push(key);
        noRouteTile ??= key;
        return key === noRouteTile
            ? { ok: false, reason: 'precondition', detail: `no route to ${key}` }
            : { ok: false, reason: 'timeout', detail: 'route-service timeout (100 ms)' };
    };
    const world = {} as Parameters<typeof gatherItems>[1];
    await gatherItems(f.session, world, [{ id: COINS, count: 1, how: 'spawn' }], walk);
    call = 1;
    await gatherItems(f.session, world, [{ id: COINS, count: 1, how: 'spawn' }], walk);
    expect(walks[0]![0]).toBe(noRouteTile!);
    expect(walks[1]!.length).toBeGreaterThan(1);
    expect(walks[1]![0]).not.toBe(noRouteTile!);
});

test('noRouteLast keeps the order and moves only the tiles with no route to the end', () => {
    const a = { x: 1, z: 1, level: 0 }, b = { x: 2, z: 2, level: 0 }, c = { x: 3, z: 3, level: 0 };
    expect(noRouteLast([a, b, c], new Set(['1,1,0']))).toEqual([b, c, a]);
    expect(noRouteLast([a, b, c], undefined)).toEqual([a, b, c]);
});

test('doorThresholdStep crosses onto the door tile from outside and steps inside from the doorway', () => {
    expect(doorThresholdStep({ x: 3089, z: 3258 }, { x: 3088, z: 3258 }, { x: 3087, z: 3261 })).toEqual({ x: 3088, z: 3258 });
    expect(doorThresholdStep({ x: 3088, z: 3258 }, { x: 3088, z: 3258 }, { x: 3087, z: 3261 })).toEqual({ x: 3088, z: 3259 });
});

test('indoor table spawn opens Aggie door, steps through the doorway, and picks up without falling back', async () => {
    const TOMATO = 1982;
    let tick = 10, doorOpen = false;
    let at = { x: 3089, z: 3260 };
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const actions: string[] = [];
    const session = {
        sdk: {
            getState: () => ({
                tick,
                inventory: inv,
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: inv.length ? [] : [{
                    id: TOMATO, name: 'Tomato', x: 3087, z: 3261, level: 0,
                    distance: Math.max(Math.abs(at.x - 3087), Math.abs(at.z - 3261)),
                    reachable: false,
                }],
                nearbyLocs: [{
                    id: 1530, name: 'Door', x: 3088, z: 3258, level: 0, distance: 2, reachable: true,
                    optionsWithIndex: [{ opIndex: 1, text: doorOpen ? 'Close' : 'Open' }],
                }],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: {
            interactLoc: async (loc: any) => {
                actions.push(`open:${loc.x},${loc.z}`);
                doorOpen = true;
                return { success: true };
            },
            walkTo: async (x: number, z: number, tol: number) => {
                actions.push(`walkTo:${x},${z},${tol}`);
                at = { x, z };
                return { success: true };
            },
            pickupItem: async () => {
                actions.push(`pickup:${at.x},${at.z}`);
                if (!doorOpen || at.x > 3088) return { success: false, reason: 'cant_reach', message: 'Cannot reach Tomato - path blocked' };
                inv.push({ id: TOMATO, name: 'Tomato', count: 1, slot: 0 });
                return { success: true };
            },
        },
    } as unknown as Session;
    const walks: string[] = [];
    const err = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: TOMATO, count: 1, how: 'spawn' }], async to => {
        walks.push(`${to.x},${to.z}`);
        return { ok: true };
    });
    expect(err).toBeNull();
    expect(inv).toHaveLength(1);
    expect(walks).toHaveLength(1);
    expect(actions).toEqual(['open:3088,3258', 'walkTo:3088,3258,0', 'pickup:3088,3258']);
});

test('indoor spawn retries opening a newly blocking door after pickupItem returns cant_reach', async () => {
    const TOMATO = 1982;
    let tick = 10, doorOpen = false, firstPickup = true;
    let at = { x: 3089, z: 3259 };
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const actions: string[] = [];
    const session = {
        sdk: {
            getState: () => ({
                tick,
                inventory: inv,
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: inv.length ? [] : [{
                    id: TOMATO, name: 'Tomato', x: 3087, z: 3261, level: 0,
                    distance: Math.max(Math.abs(at.x - 3087), Math.abs(at.z - 3261)),
                    reachable: true,
                }],
                nearbyLocs: [{
                    id: 1530, name: 'Door', x: 3088, z: 3258, level: 0, distance: 1, reachable: true,
                    optionsWithIndex: [{ opIndex: 1, text: doorOpen ? 'Close' : 'Open' }],
                }],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: {
            interactLoc: async (loc: any) => {
                actions.push(`open:${loc.x},${loc.z}`);
                doorOpen = true;
                return { success: true };
            },
            walkTo: async (x: number, z: number, tol: number) => {
                actions.push(`walkTo:${x},${z},${tol}`);
                at = { x, z };
                return { success: true };
            },
            pickupItem: async () => {
                actions.push(`pickup:${at.x},${at.z}`);
                if (firstPickup) {
                    firstPickup = false;
                    return { success: false, reason: 'cant_reach', message: 'Cannot reach Tomato - path blocked' };
                }
                if (!doorOpen || at.x > 3088) return { success: false, reason: 'cant_reach', message: 'Cannot reach Tomato - path blocked' };
                inv.push({ id: TOMATO, name: 'Tomato', count: 1, slot: 0 });
                return { success: true };
            },
        },
    } as unknown as Session;
    const err = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: TOMATO, count: 1, how: 'spawn' }], async () => ({ ok: true }));
    expect(err).toBeNull();
    expect(inv).toHaveLength(1);
    expect(actions).toEqual(['pickup:3089,3259', 'open:3088,3258', 'walkTo:3088,3258,0', 'pickup:3088,3258']);
});

/** Aggie's tomato (3087,3261) with no door in view: the pickup is refused as blocked for the first `blocked` tries. */
function blockedTomato(blocked: number, taken = false) {
    const TOMATO = 1982;
    let tick = 10, pickups = 0;
    const at = { x: 3088, z: 3258 };
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const session = {
        sdk: {
            getState: () => ({
                tick,
                inventory: inv,
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: inv.length || (taken && pickups >= blocked) ? [] : [{ id: TOMATO, name: 'Tomato', x: 3087, z: 3261, level: 0, distance: 3, reachable: true }],
                nearbyLocs: [],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: {
            interactLoc: async () => ({ success: true }),
            walkTo: async () => ({ success: true }),
            pickupItem: async () => {
                if (pickups++ < blocked) return { success: false, reason: 'cant_reach', message: 'Cannot reach Tomato - path blocked' };
                inv.push({ id: TOMATO, name: 'Tomato', count: 1, slot: 0 });
                return { success: true };
            },
        },
    } as unknown as Session;
    const walks: string[] = [];
    const near = { x: 3087, z: 3261, level: 0 };
    const run = (withNear: boolean) => gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: TOMATO, count: 1, how: 'spawn' }], async to => {
        walks.push(`${to.x},${to.z}`);
        return { ok: true };
    }, withNear ? { destination: near, near } : {});
    return { run, walks, inv };
}

test('a blocked planned spawn is walked to again, and no far spawn is tried', async () => {
    const again = blockedTomato(2);
    expect(await again.run(true)).toBeNull();
    expect(again.walks).toEqual(['3087,3261', '3087,3261', '3087,3261']);
    expect(again.inv).toHaveLength(1);

    // The other tomatoes are over 100 tiles off (live NotHaggis: Feldip Hills, 664 ticks), so the gather ends at the planned one.
    const shut = blockedTomato(Infinity);
    expect(await shut.run(true)).toStartWith(NEAR_BLOCKED);
    expect(shut.walks).toEqual(['3087,3261', '3087,3261', '3087,3261']);
});

test('without a planned spawn, or once a rival takes the item there, the other spawns stay open', async () => {
    const free = blockedTomato(Infinity);
    await free.run(false);
    expect(new Set(free.walks).size).toBeGreaterThan(1);

    const taken = blockedTomato(1, true);
    expect(await taken.run(true)).not.toStartWith(NEAR_BLOCKED);
    expect(new Set(taken.walks).size).toBeGreaterThan(1);
});

test('farFromNear compares the round trip with one respawn', () => {
    const near = { x: 3087, z: 3261, level: 0 };
    expect(farFromNear(near, { x: 2584, z: 2966, level: 0 })).toBe(true);
    expect(farFromNear(near, { x: 3187, z: 3261, level: 0 })).toBe(false);
    expect(farFromNear(near, { x: 3188, z: 3261, level: 0 })).toBe(true);
    expect(farFromNear(near, { x: 3087, z: 3261, level: 1 })).toBe(true);
});

// Route chain 52341837754 seed 8: the Squire stepped after the first click, the bot stood 8 ticks at 2979,3342 and the
// run ended with "Dialog did not open".
test('a talk that opens no page is clicked again at the present tile of the NPC, three times at most', async () => {
    const run = async (opensAt: number, message = 'Dialog did not open') => {
        const npc = { id: 606, index: 5, name: 'Squire', x: 2978, z: 3342 };
        const clicks: number[] = [];
        const s = {
            sdk: { getState: () => ({ nearbyNpcs: [{ ...npc, x: npc.x - clicks.length }] }), getDialog: () => null },
            bot: { talkTo: async (n: { x: number }) => { clicks.push(n.x); return clicks.length === opensAt ? { success: true } : { success: false, message }; } },
        } as unknown as Session;
        return { why: await talkToWalking(s, npc), clicks };
    };
    expect(await run(1)).toEqual({ why: null, clicks: [2978] });
    expect(await run(2)).toEqual({ why: null, clicks: [2978, 2977] });
    expect(await run(9)).toEqual({ why: 'Dialog did not open', clicks: [2978, 2977, 2976] });
    expect(await run(9, 'Cannot reach Squire')).toEqual({ why: 'Cannot reach Squire', clicks: [2978] });
});
