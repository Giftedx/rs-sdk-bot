import { expect, test } from 'bun:test';
import {
    BAKER_EAST_BLOCKERS,
    BAKER_EAST_STALL,
    BAKER_EAST_TILES,
    BAKER_TUCK_TILE,
    bakerEastSight,
    bakerSeesTile,
    guardSeesTuck,
    pickBakerEastTile,
    stallCombatState,
    stealAtBakerTuck,
    stealOption,
    tuckAction,
    tuckStall,
    tuckTick,
} from '../src/gather/baker-tuck';
import { geometricStallSight, tileWatchedNextTick } from '../src/gather/stall-sight';
import { BAKERY_STALL, stallRecipes, stealStall } from '../src/gather/thieving';

const stall = (x: number, z: number, name = "Baker's stall", steal = true) => ({
    id: steal ? 2561 : 634,
    name,
    x,
    z,
    level: 0,
    optionsWithIndex: steal ? [{ text: 'Steal-from', opIndex: 2 }] : [],
});

test('the tucked tile is east of the east stall, between the boxes and the barrel', () => {
    // m41_51.jm2: stall 2561 at local 43,46 (2x2), boxes3 at 45,47, barrel at 45,45.
    expect(BAKER_EAST_STALL).toEqual({ x: 2667, z: 3310, level: 0 });
    expect({ ...BAKER_TUCK_TILE }).toEqual({ x: 2669, z: 3310, level: 0 });
    expect(BAKER_TUCK_TILE.x - BAKER_EAST_STALL.x).toBe(2);
});

test('the thief takes only the east stall while it shows its Steal option', () => {
    const west = stall(2655, 3311);
    const east = stall(2667, 3310);
    expect(tuckStall([west, east])).toBe(east);
    expect(tuckStall([west])).toBeUndefined();
    // After a steal the stall is a bare market stall for 8 ticks.
    expect(tuckStall([west, stall(2667, 3310, 'Market stall', false)])).toBeUndefined();
    expect(stealOption(east)).toBe(2);
});

test('a guard in sight holds the steal; the Baker does not', () => {
    const sees = () => true;
    const guard = { id: 32, name: 'Guard', x: 2672, z: 3310, inCombat: false };
    const baker = { id: 571, name: 'Baker', x: 2669, z: 3310, inCombat: false };
    expect(guardSeesTuck([guard], sees)).toBe(true);
    expect(guardSeesTuck([{ ...guard, inCombat: true }], sees)).toBe(false);
    expect(guardSeesTuck([guard], () => false)).toBe(false);
    expect(guardSeesTuck([baker], sees)).toBe(false);
    // Seven tiles off: one step leaves it six off, past the 5-tile sight.
    expect(guardSeesTuck([{ ...guard, x: 2676 }], sees)).toBe(false);
});

test('a guard who steps away can open his view, so the thief looks at each step that the guard can take', () => {
    // Practice run 51827216810, seed 8: the click left with the guard at 2664,3310. He stepped to 2663,3311 and saw the thief north of the stall.
    const recipe = { ...stallRecipes().find(r => r.name === BAKERY_STALL)!, owners: [] };
    const guard = { id: 32, name: 'Guard', x: 2664, z: 3310, inCombat: false };
    const north = { x: 2668, z: 3312 };
    expect(bakerEastSight(2664, 3310, north.x, north.z, 0)).toBe(false);
    expect(bakerEastSight(2665, 3311, north.x, north.z, 0)).toBe(false);
    expect(bakerEastSight(2663, 3311, north.x, north.z, 0)).toBe(true);
    expect(tileWatchedNextTick(north, [guard], recipe, bakerEastSight)).toBe(true);
    // The stall, the boxes and the barrel still hide the tucked tile from the same guard, and nobody looks from inside a stall.
    expect(guardSeesTuck([guard], bakerEastSight)).toBe(false);
    expect(bakerEastSight(2668, 3309, BAKER_TUCK_TILE.x, BAKER_TUCK_TILE.z, 0)).toBe(false);
});

test('the stall loop walks to the tucked tile, makes room, eats, and steals', () => {
    const v = { done: false, atTuck: true, hpLow: false, canEat: false, free: 5, canDrop: false };
    expect(tuckAction(v)).toBe('steal');
    expect(tuckAction({ ...v, done: true })).toBe('done');
    expect(tuckAction({ ...v, atTuck: false })).toBe('walk');
    expect(tuckAction({ ...v, free: 0 })).toBe('full');
    expect(tuckAction({ ...v, free: 0, canDrop: true })).toBe('drop');
    expect(tuckAction({ ...v, hpLow: true })).toBe('stop');
    expect(tuckAction({ ...v, hpLow: true, canEat: true })).toBe('eat');
});

test('a refused click is seen two ticks on and the next click leaves in that tick', () => {
    // Practice seeds 7-9 (hosted run 49984061466): 18-58 refusals for 21-25 steals; each cost a 3-tick loot wait.
    const up = { stallUp: true, guard: false };
    const sent = tuckTick({ pending: null, tick: 100, loot: 4, ...up });
    expect(sent).toEqual({ pending: { tick: 100, loot: 4 }, click: true, result: undefined });
    // T+1: the click is in flight. No second click.
    expect(tuckTick({ pending: sent.pending, tick: 101, loot: 4, ...up })).toEqual({ pending: sent.pending, click: false });
    // T+2: the stall still shows and no loot came: refused, click again now.
    expect(tuckTick({ pending: sent.pending, tick: 102, loot: 4, ...up })).toEqual({ pending: { tick: 102, loot: 4 }, click: true, result: 'refused' });
    // T+2: loot came and the stall is bare: stolen, no click.
    expect(tuckTick({ pending: sent.pending, tick: 102, loot: 5, stallUp: false, guard: false })).toEqual({ pending: null, click: false, result: 'stolen' });
    // A rival took the stall: the click clears after 3 ticks.
    expect(tuckTick({ pending: sent.pending, tick: 102, loot: 4, stallUp: false, guard: false }).click).toBe(false);
    expect(tuckTick({ pending: sent.pending, tick: 103, loot: 4, stallUp: false, guard: false })).toEqual({ pending: null, click: false, result: 'lost' });
    // A guard in sight holds the click.
    expect(tuckTick({ pending: null, tick: 100, loot: 4, stallUp: true, guard: true }).click).toBe(false);
});

// A market with the east baker's stall. A steal works only from the tucked tile: it gives one cake, and the stall is
// bare for 8 ticks. `guardUntil` keeps a guard beside the tile until that tick.
function market(o: {
    at?: { x: number; z: number };
    guardUntil?: number;
    bare?: number;
    npcs?: (tick: number) => { id: number; name: string; x: number; z: number; inCombat: boolean }[];
    inCombat?: (tick: number) => boolean;
    allowTiles?: readonly { x: number; z: number }[];
    gameMessages?: (tick: number) => { text: string; tick: number; observationId?: number }[];
} = {}) {
    let tick = 0;
    let pos = o.at ?? { ...BAKER_TUCK_TILE };
    let bareUntil = -1;
    const clicks: { tick: number; x: number; z: number }[] = [];
    const listeners = new Set<() => void>();
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const state = () => ({
        player: {
            worldX: pos.x,
            worldZ: pos.z,
            level: 0,
            lifeId: 1,
            respawnCount: 0,
            isDead: false,
            combat: { inCombat: o.inCombat?.(tick) ?? false },
        },
        inventory: inv,
        gameMessages: o.gameMessages?.(tick) ?? [],
        nearbyLocs: tick < bareUntil ? [stall(2667, 3310, 'Market stall', false)] : [stall(2667, 3310)],
        nearbyNpcs: o.npcs
            ? o.npcs(tick)
            : tick < (o.guardUntil ?? -1)
                ? [{ id: 32, name: 'Guard', x: 2671, z: 3310, inCombat: false }]
                : [],
    });
    const timer = setInterval(() => {
        tick++;
        for (const f of [...listeners]) f();
    }, 1);
    const allowed = (x: number, z: number) =>
        o.allowTiles ? o.allowTiles.some(t => t.x === x && t.z === z) : x === BAKER_TUCK_TILE.x && z === BAKER_TUCK_TILE.z;
    const session: any = {
        name: 'tuck-fixture',
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        ended: new Promise(() => {}),
        direct: async (a: any) => {
            if (a.type !== 'interactLoc') return { success: false };
            clicks.push({ tick, x: pos.x, z: pos.z });
            if (!allowed(pos.x, pos.z) || tick < bareUntil) return { success: false };
            inv.push({ id: 1891, name: 'Cake', count: 1, slot: inv.length });
            bareUntil = tick + (o.bare ?? 8);
            return { success: true };
        },
        sdk: {
            getState: state,
            getInventory: () => inv,
            getSkill: (n: string) => (n === 'Thieving' ? { level: 5, baseLevel: 5 } : { level: 10, baseLevel: 10 }),
            getSkillXp: () => 16 * inv.length,
        },
        bot: {
            dismissBlockingUI: async () => ({ success: true }),
            walkTo: async (x: number, z: number) => {
                pos = { x, z };
                return { success: true };
            },
        },
    };
    return { session, inv, clicks, tick: () => tick, dispose: () => clearInterval(timer) };
}

test('the stall skiller takes the baker recipe to the tucked tile and steals there', async () => {
    const recipe = stallRecipes().find(r => r.name === BAKERY_STALL)!;
    const m = market({ at: { x: 2657, z: 3311 } });
    try {
        const r = await stealStall(m.session, recipe.name, 2, 60);
        expect(r).toMatchObject({ ok: true, made: 2, loot: { 1891: 2 }, preserved: true });
        // Steal at tick 0, the stall back at 8, the second loot at 9: the last loot ends the work in its own tick.
        expect(r.ticks).toBeLessThanOrEqual(10);
        expect(m.clicks.length).toBeGreaterThanOrEqual(2);
        expect(m.clicks.every(c => c.x === BAKER_TUCK_TILE.x && c.z === BAKER_TUCK_TILE.z)).toBe(true);
    } finally {
        m.dispose();
    }
});

test('each steal calls onSteal, and a guard in sight holds the click', async () => {
    const m = market({ guardUntil: 6 });
    try {
        let calls = 0;
        const r = await stealAtBakerTuck(m.session, { done: () => m.inv.length >= 2, deadline: m.tick() + 60, onSteal: () => calls++ });
        expect(r).toMatchObject({ stolen: 2, why: 'done' });
        expect(calls).toBe(2);
        expect(r.guardTicks).toBeGreaterThan(0);
        expect(m.clicks[0]!.tick).toBeGreaterThanOrEqual(6);
        expect(r.ticks).toBeLessThanOrEqual(16);
    } finally {
        m.dispose();
    }
});

test('a visit with maxWatched ends after a guard kept the stall shut that long, and a short look does not end it', async () => {
    const long = market({ guardUntil: 40 }), short = market({ guardUntil: 6 });
    try {
        const shut = await stealAtBakerTuck(long.session, { done: () => long.inv.length >= 2, deadline: long.tick() + 60, maxWatched: 10 });
        expect(shut).toMatchObject({ stolen: 0, why: 'guard' });
        expect(shut.ticks).toBeLessThanOrEqual(12);
        expect(long.clicks).toEqual([]);
        expect(await stealAtBakerTuck(short.session, { done: () => short.inv.length >= 2, deadline: short.tick() + 60, maxWatched: 10 })).toMatchObject({ stolen: 2, why: 'done' });
    } finally {
        long.dispose();
        short.dispose();
    }
});

test('a click in flight when a wait times out still counts its steal', async () => {
    // A stall that never goes bare: a click every other tick, so some wait ends in the tick that sends a click.
    const m = market({ bare: 0 });
    try {
        let calls = 0;
        const r = await stealAtBakerTuck(m.session, { done: () => m.inv.length >= 15, deadline: m.tick() + 200, onSteal: () => calls++ });
        expect(r).toMatchObject({ stolen: 15, refused: 0, why: 'done' });
        expect(calls).toBe(15);
        expect(m.clicks).toHaveLength(15);
    } finally {
        m.dispose();
    }
});

test('bakerSeesTile uses east stall blockers so the west side is shielded from the east Baker', () => {
    const ownerSight = (x: number, z: number, toX: number, toZ: number) => geometricStallSight(x, z, toX, toZ, BAKER_EAST_BLOCKERS);
    const bakerOnTuck = [{ id: 571, name: 'Baker', x: 2669, z: 3310, inCombat: false }];
    const bakerEast = [{ id: 571, name: 'Baker', x: 2671, z: 3310, inCombat: false }];
    const bakerBehindBoxes = [{ id: 571, name: 'Baker', x: 2669, z: 3312, inCombat: false }];
    const bakerWest = [{ id: 571, name: 'Baker', x: 2666, z: 3310, inCombat: false }];
    expect(bakerSeesTile(BAKER_TUCK_TILE, bakerOnTuck, ownerSight)).toBe(true);
    expect(bakerSeesTile(BAKER_TUCK_TILE, bakerEast, ownerSight)).toBe(true);
    expect(bakerSeesTile({ x: 2666, z: 3310 }, bakerOnTuck, ownerSight)).toBe(false);
    expect(bakerSeesTile({ x: 2666, z: 3310 }, bakerEast, ownerSight)).toBe(false);
    expect(bakerSeesTile(BAKER_TUCK_TILE, bakerBehindBoxes, ownerSight)).toBe(false);
    expect(bakerSeesTile(BAKER_TUCK_TILE, bakerWest, ownerSight)).toBe(false);
});

test('the line of sight is the one of the server, with blockers on any tile', () => {
    const rsmod = require('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') as typeof import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    const X = 1000, Z = 1000, SIZE = 12, LOC_BLOCKS_SIGHT = 131072;
    let seed = 7;
    const roll = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    let blind = 0, seen = 0;
    for (let round = 0; round < 40; round++) {
        const blockers = Array.from({ length: 6 }, () => ({ x: X + roll(SIZE), z: Z + roll(SIZE), width: 1 + roll(2), length: 1 + roll(2) }));
        for (let x = X - 1; x <= X + SIZE + 1; x++) for (let z = Z - 1; z <= Z + SIZE + 1; z++) {
            const on = blockers.some(b => x >= b.x && x < b.x + b.width && z >= b.z && z < b.z + b.length);
            rsmod.__set(x, z, 0, on ? LOC_BLOCKS_SIGHT : 0);
        }
        for (let i = 0; i < 400; i++) {
            const [x, z, toX, toZ] = [X + roll(SIZE), Z + roll(SIZE), X + roll(SIZE), Z + roll(SIZE)];
            const server = rsmod.hasLineOfSight(0, x, z, toX, toZ, 1, 1, 1, 1, 0);
            if (geometricStallSight(x, z, toX, toZ, blockers) !== server) throw Error(`${x},${z} -> ${toX},${toZ} server=${server} ${JSON.stringify(blockers)}`);
            if (server) seen++;
            else blind++;
        }
    }
    expect(Math.min(seen, blind)).toBeGreaterThan(1_000);
    for (let x = X - 1; x <= X + SIZE + 1; x++) for (let z = Z - 1; z <= Z + SIZE + 1; z++) rsmod.__set(x, z, 0, 0);
});

test('the Baker sees the tucked tile past the corner of the boxes', () => {
    const sight = (x: number, z: number, toX: number, toZ: number) => geometricStallSight(x, z, toX, toZ, BAKER_EAST_BLOCKERS);
    const baker = (x: number, z: number) => [{ id: 571, name: 'Baker', x, z, inCombat: false }];
    expect(bakerSeesTile(BAKER_TUCK_TILE, baker(2671, 3313), sight)).toBe(true);
    expect(bakerSeesTile(BAKER_TUCK_TILE, baker(2672, 3314), sight)).toBe(true);
    expect(bakerSeesTile(BAKER_TUCK_TILE, baker(2670, 3313), sight)).toBe(false);
});

test('pickBakerEastTile prefers the tucked tile, switches to shielded west side when Baker watches, or returns null', () => {
    const sight = (x: number, z: number, toX: number, toZ: number) => geometricStallSight(x, z, toX, toZ, BAKER_EAST_BLOCKERS);
    expect(pickBakerEastTile(BAKER_TUCK_TILE, [], sight, sight)).toEqual(BAKER_TUCK_TILE);
    const bakerOnTuck = [{ id: 571, name: 'Baker', x: 2669, z: 3310, inCombat: false }];
    expect(pickBakerEastTile(BAKER_TUCK_TILE, bakerOnTuck, sight, sight)).toEqual({ x: 2666, z: 3310, level: 0 });
    const guardsEverywhere = BAKER_EAST_TILES.map((t, i) => ({ id: 32, name: 'Guard', x: t.x, z: t.z + (i === 0 ? 0 : 0), inCombat: false }));
    expect(pickBakerEastTile(BAKER_TUCK_TILE, guardsEverywhere, sight, sight)).toBeNull();
});

test('three unanswered steals move the thief to a safe alternate tile before another click', async () => {
    const m = market({ allowTiles: [{ x: 2666, z: 3310 }] });
    try {
        const r = await stealAtBakerTuck(m.session, { done: () => m.inv.length >= 1, deadline: m.tick() + 25 });
        expect(r).toMatchObject({ stolen: 1, refused: 3, why: 'done' });
        expect(m.clicks.map(c => c.x)).toEqual([2669, 2669, 2669, 2666]);
    } finally { m.dispose(); }
});

test('stealAtBakerTuck sends zero doomed clicks when Baker watches the tucked tile and steps to the shielded west tile', async () => {
    const m = market({
        npcs: () => [{ id: 571, name: 'Baker', x: 2669, z: 3310, inCombat: false }],
        allowTiles: [{ x: 2666, z: 3310 }],
    });
    try {
        const r = await stealAtBakerTuck(m.session, { done: () => m.inv.length >= 2, deadline: m.tick() + 60 });
        expect(r).toMatchObject({ stolen: 2, refused: 0, why: 'done' });
        expect(m.clicks.filter(c => c.x === BAKER_TUCK_TILE.x && c.z === BAKER_TUCK_TILE.z)).toHaveLength(0);
        expect(m.clicks.every(c => c.x === 2666 && c.z === 3310)).toBe(true);
    } finally {
        m.dispose();
    }
});

test('stealAtBakerTuck exits immediately with combat when a guard is engaged beside the thief', async () => {
    const recipe = stallRecipes().find(r => r.name === BAKERY_STALL)!;
    const combat = stallCombatState(
        {
            player: { worldX: 2669, worldZ: 3310, combat: { inCombat: true } },
            nearbyNpcs: [{ id: 32, name: 'Guard', x: 2670, z: 3310, inCombat: true }],
        },
        recipe,
    );
    expect(combat).toEqual({ inCombat: true, guardEngaged: true });

    const m = market({
        inCombat: () => true,
        npcs: () => [{ id: 32, name: 'Guard', x: 2670, z: 3310, inCombat: true }],
    });
    try {
        const r = await stealAtBakerTuck(m.session, { done: () => m.inv.length >= 2, deadline: m.tick() + 60 });
        expect(r).toMatchObject({ stolen: 0, refused: 0, why: 'combat' });
        expect(m.clicks).toHaveLength(0);
        expect(r.ticks).toBeLessThanOrEqual(3);
    } finally {
        m.dispose();
    }
});

test('stealAtBakerTuck holds clicks during brief non-guard combat and resumes once combat clears', async () => {
    const m = market({
        inCombat: tick => tick < 5,
        npcs: () => [],
    });
    try {
        const r = await stealAtBakerTuck(m.session, { done: () => m.inv.length >= 2, deadline: m.tick() + 60 });
        expect(r).toMatchObject({ stolen: 2, refused: 0, why: 'done' });
        expect(m.clicks[0]!.tick).toBeGreaterThanOrEqual(5);
    } finally {
        m.dispose();
    }
});
