import { expect, test } from 'bun:test';
import { altarAllowed, isSafePassingAltarLoc, passingAltarPrayOp, pickBestAltar, PRAYER_ALTARS } from '../src/altar-catalog';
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
