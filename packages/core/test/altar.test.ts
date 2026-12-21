import { expect, test } from 'bun:test';
import { altarAllowed, isSafePassingAltarLoc, passingAltarPrayOp, pickBestAltar, PRAYER_ALTARS, rankAltarCandidates } from '../src/altar-catalog';
import { rechargePrayerNearest } from '../src/altar';
import { loadTravel } from '../src/travel';
import { walkPath, type PathDeps, type PathLoc } from '../src/walk';
import { createWorld, type PathLength, type Tile } from '../src/world';
import { initPathfinding } from '../../../vendor/rs-sdk/sdk/pathfinding';
import * as rsmod from '../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder';

test('every safe Rev-289 altar stand tile is walkable and adjacent to its altar footprint', () => {
    initPathfinding();
    for (const a of PRAYER_ALTARS) {
        const d = Math.max(Math.abs(a.stand.x - a.x), Math.abs(a.stand.z - a.z));
        expect(d).toBeGreaterThanOrEqual(1);
        expect(d).toBeLessThanOrEqual(2);
        expect(a.stand.level).toBe(a.level);
        if (a.safe) {
            expect(rsmod.isFlagged(a.stand.x, a.stand.z, a.level, 0x100 | 0x200000)).toBe(false);
        }
    }
});

test('passingAltarPrayOp accepts safe altars with Pray-at and rejects Wilderness / trapped / Look-only locs', () => {
    expect(passingAltarPrayOp({ id: 409, x: 3253, z: 3486, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }, 0)).toBe(1);
    expect(passingAltarPrayOp({ id: 3521, x: 3441, z: 9740, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }, 1)).toBe(1);
    expect(passingAltarPrayOp({ id: 3521, x: 3441, z: 9740, optionsWithIndex: [{ text: 'Look', opIndex: 1 }] }, 1)).toBeNull();
    expect(passingAltarPrayOp({ id: 411, x: 3239, z: 3607, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }, 0)).toBeNull(); // Wilderness Chaos Temple
    expect(passingAltarPrayOp({ id: 412, x: 3060, z: 3500, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }, 0)).toBeNull(); // trapped chaos altar
    expect(isSafePassingAltarLoc({ id: 2640, x: 3051, z: 3498, options: ['Pray-at'] }, 1)).toBe(true);
});

test('altarAllowed checks safe flag, Prayer guild skill, and quest requirements', () => {
    const guildAltar = PRAYER_ALTARS.find(a => a.id === 2640)!;
    const westArdyAltar = PRAYER_ALTARS.find(a => a.name.includes('West Ardougne'))!;
    const entranaAltar = PRAYER_ALTARS.find(a => a.name.includes('Entrana'))!;
    expect(altarAllowed(guildAltar, { skills: { prayer: 30 }, varps: {}, items: [] })).toBe(false);
    expect(altarAllowed(guildAltar, { skills: { prayer: 31 }, varps: {}, items: [] })).toBe(true);
    expect(altarAllowed(westArdyAltar, { skills: {}, varps: {}, items: [] })).toBe(false);
    expect(altarAllowed(westArdyAltar, { skills: {}, varps: {}, questStages: { plaguecity: 29 }, items: [] })).toBe(true);
    expect(altarAllowed(entranaAltar, { skills: {}, varps: {}, items: [] })).toBe(false);
    expect(altarAllowed(entranaAltar, { skills: {}, varps: {}, items: [] }, { allowUnsafe: true })).toBe(true);
});

test('pickBestAltar selects teleport-reachable or direct closest altar over distant Monastery', () => {
    loadTravel('');
    const dist: PathLength = (a, b, _bl, tol) => {
        if (a.level !== b.level) return null;
        const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
        return d <= 90 ? Math.max(0, d - tol) : null;
    };
    const varrockTele = loadTravel().find(t => t.id.startsWith('spell:varrock_teleport'))!;
    const world = createWorld({ transports: [], doors: [], travel: [varrockTele], pathLength: dist });

    // From Ardougne South Bank (2655,3283,0), East Ardougne Church (2617,3309) beats Monastery (2604,3208)
    const fromArdyBank: Tile = { x: 2655, z: 3283, level: 0 };
    const pickedArdy = pickBestAltar(world, fromArdyBank, { skills: { magic: 1 }, varps: {}, items: [] });
    expect(pickedArdy?.altar.name).toBe('East Ardougne Church Altar');

    // From a remote tile (e.g. 2450, 3200) with Varrock Tele runes, Varrock Teleport -> SE Varrock Altar (47t) beats Varrock East (63t) and direct Monastery!
    const fromRemote: Tile = { x: 2450, z: 3200, level: 0 };
    const pickedTele = pickBestAltar(world, fromRemote, {
        skills: { magic: 30 },
        varps: {},
        items: ['lawrune', 'airrune', 'firerune'],
        counts: { lawrune: 5, airrune: 10, firerune: 5 },
    });
    expect(pickedTele?.altar.name).toBe('Varrock South-East Chaos Altar');
    expect(pickedTele?.plan.legs.some(l => l.kind === 'travel')).toBe(true);
});

test('walkPath recharges prayer opportunistically when passing a safe altar and never stalls', async () => {
    let x = 3240, z = 3206, tick = 0, clickX = 3240, prayerPoints = 20;
    const listeners = new Set<() => void>();
    const inputs: string[] = [];
    const altarLoc: PathLoc = { id: 409, x: 3243, z: 3205, name: 'Altar', optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] };
    const deps: PathDeps = {
        pos: () => ({ x, z, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: (tx) => { clickX = tx; inputs.push(`walk:${tx}`); },
        interactLoc: (l) => { inputs.push(`pray:${l.x},${l.z}`); prayerPoints = 83; },
        locs: () => [altarLoc],
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
        prayer: () => ({ points: prayerPoints, max: 83 }),
        inCombat: () => false,
        inWilderness: () => false,
    };
    const p = walkPath(deps, [{ x: 3260, z: 3206, tol: 1 }]);
    for (let i = 0; i < 60; i++) {
        const done = await Promise.race([p, Promise.resolve(null)]);
        if (done) {
            expect(done.ok).toBe(true);
            expect(prayerPoints).toBe(83);
            expect(inputs.some(v => v.startsWith('pray:'))).toBe(true);
            return;
        }
        tick++;
        for (let k = 0; k < 2; k++) {
            const nx = x + Math.sign(clickX - x);
            if (nx === x) break;
            x = nx;
        }
        for (const l of [...listeners]) l();
    }
    throw new Error('walkPath did not finish');
});

test('rechargePrayerNearest uses pickBestAltar and prays until baseLevel', async () => {
    let points = 40;
    const prayedAt: Array<{ x: number; z: number; id: number }> = [];
    const listeners = new Set<() => void>();
    const altar = PRAYER_ALTARS.find(a => a.name === 'East Ardougne Church Altar')!;
    const dist: PathLength = (a, b, _bl, tol) => Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - tol);
    const world = createWorld({ transports: [], doors: [], travel: [], pathLength: dist });
    const session: any = {
        tick: () => 0,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            if (a.type === 'interactLoc') {
                prayedAt.push({ x: a.x, z: a.z, id: a.locId });
                points = 83;
            }
            return { success: true };
        },
        bot: {},
        sdk: {
            getState: () => ({
                inGame: true,
                player: { worldX: altar.stand.x, worldZ: altar.stand.z, level: altar.stand.level, combat: { inCombat: false } },
                skills: [{ name: 'Prayer', level: points, baseLevel: 83 }],
                prayers: { prayerPoints: points },
                nearbyLocs: [{ id: altar.id, x: altar.x, z: altar.z, level: altar.level, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }],
                inventory: [],
                equipment: [],
            }),
        },
    };
    const timer = setInterval(() => { for (const l of [...listeners]) l(); }, 5);
    try {
        const res = await rechargePrayerNearest(session, world);
        expect(res.ok).toBe(true);
        expect(res.before).toBe(40);
        expect(res.after).toBe(83);
        expect(res.altar?.name).toBe('East Ardougne Church Altar');
        expect(prayedAt[0]).toEqual({ x: altar.x, z: altar.z, id: altar.id });
    } finally {
        clearInterval(timer);
    }
});

test('pickBestAltar does not prune cheaper stairs or Spirit Tree altars via inadmissible lower bounds', () => {
    const travelList = loadTravel('');
    // 1) Stairs altar on level 1 has higher Chebyshev + old +12 penalty than a level-0 altar behind a wall detour,
    // yet lower actual world.route cost.
    const fromStairs: Tile = { x: 3218, z: 3490, level: 0 };
    const groundAltar = { id: 409, name: 'Ground Detour Altar', x: 3224, z: 3490, level: 0, stand: { x: 3224, z: 3490, level: 0 }, safe: true };
    const upperAltar = { id: 409, name: 'Upper Stairs Altar', x: 3208, z: 3493, level: 1, stand: { x: 3208, z: 3493, level: 1 }, safe: true };
    const stairsWorld = createWorld({
        transports: [{ locName: 'stairs', option: 'op1', from: { x: 3217, z: 3490, level: 0 }, to: { x: 3208, z: 3493, level: 1 }, exact: true, src: 'test', toSrc: 'test', handler: 'test' }],
        doors: [],
        travel: [],
        pathLength: (a, b, _bl, tol) => {
            if (a.level !== b.level) return null;
            if (a.level === 0 && a.x === fromStairs.x && b.x === groundAltar.stand.x) return 20;
            const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
            return d <= 20 ? Math.max(0, d - tol) : null;
        },
    });
    const pickedStairs = pickBestAltar(stairsWorld, fromStairs, { skills: {}, varps: {}, items: [] }, { altars: [groundAltar, upperAltar] });
    expect(pickedStairs?.altar.name).toBe('Upper Stairs Altar');
    expect(pickedStairs?.plan.cost).toBeLessThan(20);

    // 2) Spirit Tree (fixed-origin travel) altar beats a closer Chebyshev ground altar with higher walk cost.
    const spiritTree = travelList.find(t => t.kind === 'spirit_tree' && t.needs.some(n => 'varp' in n && n.varp === 'treequest'))!;
    const treeFrom = spiritTree.from!;
    const nearTreeAltar = { id: 409, name: 'Near Ground Altar', x: treeFrom.x + 25, z: treeFrom.z, level: 0, stand: { x: treeFrom.x + 25, z: treeFrom.z, level: 0 }, safe: true };
    const farTreeAltar = { id: 409, name: 'Spirit Tree Altar', x: spiritTree.to.x + 2, z: spiritTree.to.z, level: 0, stand: { x: spiritTree.to.x + 2, z: spiritTree.to.z, level: 0 }, safe: true };
    const treeWorld = createWorld({
        transports: [],
        doors: [],
        travel: [spiritTree],
        pathLength: (a, b, _bl, tol) => {
            if (a.level !== b.level) return null;
            if (a.x === treeFrom.x && b.x === nearTreeAltar.stand.x) return 50;
            const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
            return d <= 30 ? Math.max(0, d - tol) : null;
        },
    });
    const pickedTree = pickBestAltar(
        treeWorld,
        treeFrom,
        { skills: {}, varps: { treequest: 9 }, items: [] },
        { altars: [nearTreeAltar, farTreeAltar] },
    );
    expect(pickedTree?.altar.name).toBe('Spirit Tree Altar');
    expect(pickedTree?.plan.cost).toBeLessThan(50);
});

test('walkPath passing-altar timeout scales with distance for 10-tile walk', async () => {
    let x = 3240, z = 3206, clickX = 3240, prayerPoints = 10;
    const listeners = new Set<() => void>();
    const inputs: string[] = [];
    // Altar is 11 tiles away and bot walks 1 tile/tick (> fixed 8-tick window).
    const altarLoc: PathLoc = { id: 409, x: 3251, z: 3206, name: 'Altar', optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] };
    const deps: PathDeps = {
        pos: () => ({ x, z, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: (tx) => { clickX = tx; inputs.push(`walk:${tx}`); },
        interactLoc: (l) => {
            clickX = l.x - 1;
            inputs.push(`pray:${l.x},${l.z}`);
        },
        locs: () => [altarLoc],
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
        prayer: () => ({ points: prayerPoints, max: 83 }),
        inCombat: () => false,
        inWilderness: () => false,
    };
    const p = walkPath(deps, [{ x: 3260, z: 3206, tol: 1 }]);
    for (let i = 0; i < 60; i++) {
        const done = await Promise.race([p, Promise.resolve(null)]);
        if (done) {
            expect(done.ok).toBe(true);
            expect(prayerPoints).toBe(83);
            expect(inputs.filter(v => v.startsWith('pray:'))).toHaveLength(1);
            return;
        }
        if (x < clickX) x++;
        else if (x > clickX) x--;
        if (x === altarLoc.x - 1 && inputs.some(v => v.startsWith('pray:'))) prayerPoints = 83;
        for (const l of [...listeners]) l();
    }
    throw new Error('walkPath did not finish');
});

test('pickBestAltar({ stock }) and rechargePrayerNearest handle bank plans, walk legs, bot.interactLoc fallback, and ok: false', async () => {
    const travelList = loadTravel('');
    const lumTele = travelList.find(t => t.id.startsWith('spell:lumbridge_teleport'))!;
    const lumAltar = PRAYER_ALTARS.find(a => a.name === 'Lumbridge Church Altar')!;
    // Next to East Ardougne South Bank (2655,3283,0), within 90 tiles of known bank; Lumbridge Tele -> Lumbridge Altar is 21 tiles (<= FAR_WALK_TILES).
    const fromNearBank: Tile = { x: 2654, z: 3283, level: 0 };
    const stock = { coins: 0, items: { lawrune: 2, airrune: 5, earthrune: 2 } };
    const dist: PathLength = (a, b, _bl, tol) => {
        if (a.level !== b.level) return null;
        const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
        return d <= 90 ? Math.max(0, d - tol) : null;
    };

    // 1) pickBestAltar({ stock }) plans bank stop when direct route has no runes.
    const teleOnlyWorld = createWorld({ transports: [], doors: [], travel: [lumTele], pathLength: dist });
    const stockPicked = pickBestAltar(teleOnlyWorld, fromNearBank, { skills: { magic: 35 }, varps: {}, items: [] }, {
        altars: [lumAltar],
        stock,
    });
    expect(stockPicked?.altar.name).toBe(lumAltar.name);
    expect(stockPicked?.plan.bank?.items).toEqual({ lawrune: 1, airrune: 3, earthrune: 1 });

    // 2) rechargePrayerNearest executes plan.bank withdrawals + plan.bank.then (teleport + walk).
    let pos = { ...fromNearBank };
    let tick = 0;
    let points = 15;
    let bankOpen = false;
    let bankGen = 1;
    let bankItems = [
        { slot: 0, id: 563, name: 'Law rune', count: 2 },
        { slot: 1, id: 556, name: 'Air rune', count: 5 },
        { slot: 2, id: 557, name: 'Earth rune', count: 2 },
    ];
    let inv: any[] = [];
    const prayedDirect: any[] = [];
    const listeners = new Set<() => void>();
    const makeState = () => ({
        inGame: true,
        player: { worldX: pos.x, worldZ: pos.z, level: pos.level, combat: { inCombat: false } },
        skills: [
            { name: 'Prayer', level: points, baseLevel: 50 },
            { name: 'Magic', level: 35, baseLevel: 35 },
        ],
        prayers: { prayerPoints: points },
        nearbyLocs: pos.x === lumAltar.stand.x && pos.z === lumAltar.stand.z
            ? [{ id: lumAltar.id, x: lumAltar.x, z: lumAltar.z, level: lumAltar.level, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }]
            : [],
        inventory: inv,
        equipment: [],
        bank: { isOpen: bankOpen, items: bankOpen ? bankItems : [] },
    });
    const bankSession: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => (bankOpen ? { generation: bankGen, items: bankItems } : null),
        direct: async (a: any) => {
            if (a.type === 'walkTo') {
                pos = { x: a.x, z: a.z, level: pos.level };
            } else if (a.type === 'bankWithdraw') {
                const row = bankItems.find(b => b.slot === a.slot);
                if (row && row.count >= a.amount) {
                    row.count -= a.amount;
                    const existing = inv.find(i => i.id === row.id);
                    if (existing) existing.count += a.amount;
                    else inv.push({ id: row.id, name: row.name, count: a.amount, slot: inv.length });
                    bankGen++;
                }
            } else if (a.type === 'clickComponent') {
                pos = { ...lumTele.to };
            } else if (a.type === 'interactLoc') {
                prayedDirect.push({ id: a.locId, op: a.optionIndex });
                points = 50;
            }
            return { success: true };
        },
        sdk: {
            getState: makeState,
            getDialog: () => null,
            findNearbyLoc: () => null,
        },
        bot: {
            walkTo: async (x: number, z: number) => { pos = { x, z, level: pos.level }; return { success: true }; },
            openBank: async () => { bankOpen = true; bankGen++; return { success: true }; },
            withdrawItem: async (row: any, count: number) => {
                bankItems = bankItems.map(b => (b.id === row.id ? { ...b, count: b.count - count } : b)).filter(b => b.count > 0);
                inv.push({ id: row.id, name: row.name, count, slot: inv.length });
                bankGen++;
                return { success: true };
            },
            closeBank: async () => { bankOpen = false; return { success: true }; },
        },
    };
    const timer = setInterval(() => { tick++; for (const l of [...listeners]) l(); }, 5);
    try {
        const res = await rechargePrayerNearest(bankSession, teleOnlyWorld, { altars: [lumAltar], stock });
        expect(res.ok).toBe(true);
        expect(res.after).toBe(50);
        expect(prayedDirect).toEqual([{ id: lumAltar.id, op: 1 }]);
        expect(inv.map(i => [i.id, i.count]).sort((a, b) => a[0] - b[0])).toEqual([[556, 3], [557, 1], [563, 1]]);

        // 3) plan.legs (walk directly to nearby altar) + bot.interactLoc fallback when session.direct is absent.
        const prayedViaBot: any[] = [];
        const botOnlySession: any = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            sdk: { getState: makeState, findNearbyLoc: () => null },
            bot: {
                walkTo: async (x: number, z: number) => { pos = { x, z, level: pos.level }; return { success: true }; },
                interactLoc: async (loc: any, op: number) => {
                    prayedViaBot.push({ id: loc.id, op });
                    points = 50;
                    return { success: true };
                },
            },
        };
        points = 10;
        pos = { x: lumAltar.stand.x - 3, z: lumAltar.stand.z, level: 0 };
        const walkRes = await rechargePrayerNearest(botOnlySession, teleOnlyWorld, { altars: [lumAltar] });
        expect(walkRes.ok).toBe(true);
        expect(walkRes.after).toBe(50);
        expect(prayedViaBot).toEqual([{ id: lumAltar.id, op: 1 }]);

        // 4) ok: false when unreachable or missing player state.
        inv = [];
        points = 10;
        pos = { x: 1000, z: 1000, level: 0 };
        const failRes = await rechargePrayerNearest(botOnlySession, teleOnlyWorld, { altars: [lumAltar] });
        expect(failRes.ok).toBe(false);
        expect(failRes.detail).toContain('no reachable safe prayer altar');

        const noPlayerSession: any = { tick: () => 0, onTick: () => () => {}, sdk: { getState: () => ({ skills: [{ name: 'Prayer', baseLevel: 50 }], prayers: { prayerPoints: 10 } }) }, bot: {} };
        const noPlayerRes = await rechargePrayerNearest(noPlayerSession, teleOnlyWorld, { altars: [lumAltar] });
        expect(noPlayerRes.ok).toBe(false);
        expect(noPlayerRes.detail).toBe('no player state');
    } finally {
        clearInterval(timer);
    }
});

test('an altar whose search spends its share gives way to the next altar', () => {
    loadTravel('');
    const lumbridge = PRAYER_ALTARS.find(a => a.name === 'Lumbridge Church Altar')!;
    const monastery = PRAYER_ALTARS.find(a => a.name === 'Ardougne Monastery West Altar')!;
    const deadlines: number[] = [];
    const world = {
        route: (_from: Tile, to: Tile, _acct: unknown, opts?: { deadline?: number }) => {
            deadlines.push((opts?.deadline ?? 0) - performance.now());
            return to.x === lumbridge.stand.x && to.z === lumbridge.stand.z
                ? { ok: false as const, reason: 'budget' as const }
                : { ok: true as const, cost: 193, legs: [] };
        },
    };
    // Lumbridge ranks first from beside it; its search ends on "budget", and the Monastery is still tried.
    const from: Tile = { x: lumbridge.stand.x + 2, z: lumbridge.stand.z, level: 0 };
    const picked = pickBestAltar(world as any, from, { skills: { prayer: 47 }, varps: {}, items: [] }, {
        altars: [lumbridge, monastery], routeOpts: { deadline: performance.now() + 15_000 },
    });
    expect(picked?.altar.name).toBe('Ardougne Monastery West Altar');
    // The first search had a third of the 15 s, not all of it.
    expect(deadlines[0]!).toBeLessThan(5_100);
});

test('rechargePrayerNearest withholds reserveCounts runes so reserved quest exit teleports are not spent', async () => {
    loadTravel('');
    const seenItems: Array<{ x: number; z: number; items: readonly string[] }> = [];
    const lumbridge = PRAYER_ALTARS.find(a => a.name === 'Lumbridge Church Altar')!;
    const monastery = PRAYER_ALTARS.find(a => a.name === 'Ardougne Monastery West Altar')!;
    const world = {
        route: (_from: Tile, to: Tile, acct: { items?: readonly string[] }) => {
            seenItems.push({ x: to.x, z: to.z, items: acct.items ?? [] });
            return { ok: true as const, cost: 100, legs: [] };
        },
    };
    let points = 30;
    const listeners = new Set<() => void>();
    const session: any = {
        tick: () => 0,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async () => { points = 47; return { success: true }; },
        bot: {},
        sdk: {
            getState: () => ({
                inGame: true,
                player: { worldX: monastery.stand.x, worldZ: monastery.stand.z, level: 0, combat: { inCombat: false } },
                skills: [{ name: 'Prayer', level: points, baseLevel: 47 }, { name: 'Magic', level: 40, baseLevel: 40 }],
                prayers: { prayerPoints: points },
                nearbyLocs: [{ id: monastery.id, x: monastery.x, z: monastery.z, level: 0, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }],
                inventory: [
                    { id: 563, name: 'Law rune', count: 1 },
                    { id: 556, name: 'Air rune', count: 3 },
                    { id: 557, name: 'Earth rune', count: 1 },
                ],
                equipment: [],
            }),
        },
    };
    const timer = setInterval(() => { for (const l of [...listeners]) l(); }, 5);
    try {
        const res = await rechargePrayerNearest(session, world as any, {
            altars: [lumbridge, monastery],
            reserveCounts: { lawrune: 1, airrune: 3, earthrune: 1 },
        });
        expect(res.ok).toBe(true);
        expect(seenItems.length).toBeGreaterThan(0);
        for (const call of seenItems) expect(call.items).toEqual([]);
    } finally {
        clearInterval(timer);
    }
});

// A fixed travel that starts underground is not free to reach from the surface. The Kalphite burrow exit (3483,9509 to
// 3226,3108) ranked Lumbridge Church first from 2527,3413 (route cost 760, 19 to 45 s to search) before East Ardougne
// Church (cost 164, 0.1 s), and the 5 s live pick ended on it (route chains 50054769635 and 50051113099).
test('an underground travel start counts at its surface distance in the altar ranking', () => {
    const order: string[] = [];
    const world = { route: (_from: Tile, to: Tile) => { order.push(`${to.x},${to.z}`); return { ok: false as const, reason: 'no_route' as const }; } };
    const weak = { skills: { hitpoints: 10, prayer: 47, magic: 1 }, varps: {}, items: [] };
    pickBestAltar(world as never, { x: 2527, z: 3413, level: 0 }, weak, { routeOpts: { deadline: performance.now() + 5_000 } });
    expect(loadTravel().some(t => t.from && t.from.z >= 6400 && t.to.z < 6400 && Math.abs(t.to.x - 3226) <= 2 && Math.abs(t.to.z - 3108) <= 2)).toBe(true);
    expect(order[0]).toBe('2617,3308');
    expect(order.indexOf('3243,3206')).toBeGreaterThan(order.indexOf('2694,3461'));
});

// From underground, a travel that starts on the surface counts at its surface distance too: in the Ardougne sewers the
// nearest altar is East Ardougne Church by the sewer exit, not the Monastery that a raw z distance ranks first.
test('from the Ardougne sewers the altar by the sewer exit ranks first', () => {
    const weak = { skills: { hitpoints: 10, prayer: 47, magic: 1 }, varps: {}, items: [] };
    expect(rankAltarCandidates({ x: 2632, z: 9694, level: 0 }, weak, {})!.ranked[0]!.altar.name).toBe('East Ardougne Church Altar');
});

test('pickBestAltar with destination avoids teleporting to Camelot Chapel when heading from Port Sarim to Lumbridge Swamp', () => {
    const camelotAltar = PRAYER_ALTARS.find(a => a.name === 'Camelot Castle Chapel Altar')!;
    const lumbridgeAltar = PRAYER_ALTARS.find(a => a.name === 'Lumbridge Church Altar')!;
    const portSarimAltar = PRAYER_ALTARS.find(a => a.name === 'Port Sarim Church Altar')!;
    const fromPortSarim: Tile = { x: 3012, z: 3260, level: 0 };
    const lumbridgeSwamp: Tile = { x: 3144, z: 3203, level: 0 };
    const acct = {
        skills: { magic: 99, prayer: 81 },
        varps: {},
        items: ['lawrune', 'airrune', 'earthrune'],
        counts: { lawrune: 5, airrune: 10, earthrune: 1 },
    };
    const world = {
        route: (_from: Tile, to: Tile) => {
            if (to.x === camelotAltar.stand.x && to.z === camelotAltar.stand.z) return { ok: true as const, cost: 57, legs: [] };
            if (to.x === lumbridgeAltar.stand.x && to.z === lumbridgeAltar.stand.z) return { ok: true as const, cost: 40, legs: [] };
            if (to.x === portSarimAltar.stand.x && to.z === portSarimAltar.stand.z) return { ok: true as const, cost: 90, legs: [] };
            return { ok: false as const, reason: 'no_route' as const };
        },
    };
    // Without destination, Camelot (57) vs Lumbridge (40) picks by reach cost alone; if only Camelot tele is cheap (57)
    // and Lumbridge is a walk (200), without destination Camelot wins, while with destination Lumbridge wins (299 < 452).
    const walkLumbridgeWorld = {
        route: (_from: Tile, to: Tile) => {
            if (to.x === camelotAltar.stand.x && to.z === camelotAltar.stand.z) return { ok: true as const, cost: 57, legs: [] };
            if (to.x === lumbridgeAltar.stand.x && to.z === lumbridgeAltar.stand.z) return { ok: true as const, cost: 200, legs: [] };
            if (to.x === portSarimAltar.stand.x && to.z === portSarimAltar.stand.z) return { ok: true as const, cost: 90, legs: [] };
            return { ok: false as const, reason: 'no_route' as const };
        },
    };
    const altars = [camelotAltar, lumbridgeAltar, portSarimAltar];
    expect(pickBestAltar(walkLumbridgeWorld as never, fromPortSarim, acct, { altars })?.altar.name).toBe('Camelot Castle Chapel Altar');
    expect(pickBestAltar(walkLumbridgeWorld as never, fromPortSarim, acct, { altars, destination: lumbridgeSwamp })?.altar.name).toBe('Port Sarim Church Altar');
    expect(pickBestAltar(world as never, fromPortSarim, acct, { altars, destination: lumbridgeSwamp })?.altar.name).toBe('Lumbridge Church Altar');
});
