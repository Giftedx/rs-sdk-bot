import { expect, test } from 'bun:test';
import {
    cornerTiles, cornersOf, guardRoute, harmSpawns, harmThreats, huntersNear, isMulti, npcReach, pack, planAroundHarm, routeDanger, routeHarmKeep,
    routeHarmSet, runTiles, setDangerDoorAt, walkExposure, walkProfile, foodHealOf, hunts, loadHunters, walkFloorLine, walkThreats, walkVerdict,
    type WalkThreat,
} from '../src/danger';
import { floorLine } from '../src/hp-floor';
import { npcHunters } from '../../knowledge/src/npc-hunters';
import { installDoorPolicy } from '../src/world';
import { eatBeforeWalk, foodToTake, restBeforeWalk, routeHarm, walkPath, walkRoute, type PathDeps } from '../src/walk';

const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
const grid: any = await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');

// Combat 50, 67 HP, Defence 1, no food (live: Spitroaster, attacked by a wolf, two ice warriors and the big wolf on the
// White Wolf Mountain pass).
const SPIT = { skills: { attack: 83, defence: 1, strength: 1, hitpoints: 67, ranged: 1, prayer: 47, magic: 31 }, counts: {} };
// Combat 126, 99 HP: above 2 x the wolves (vislevel 25), not above 2 x the big wolf (73).
const STRONG = { skills: { attack: 99, defence: 99, strength: 99, hitpoints: 99, ranged: 99, prayer: 99, magic: 99 }, counts: {} };
const CATHERBY = { x: 2809, z: 3436 }, TAVERLEY = { x: 2895, z: 3445 };

const threat = (o: Partial<WalkThreat>): WalkThreat => ({ id: 1, name: 'T', x: 100, z: 100, level: 0, r: 3, vislevel: 20, tooStrong: true, distant: false, maxHit: 4, attackRoll: 2000, attackRate: 4, ...o });
const line = (x0: number, x1: number, z: number) => Array.from({ length: x1 - x0 + 1 }, (_, i) => ({ x: x0 + i, z }));

test('a hunter with the too-strong rule skips a player above 2 x its vislevel outside the Wilderness only', () => {
    const p = (combat: number) => ({ combat, hp: 50, defence: 1, foodHeal: 0, runTiles: 0 });
    const t = threat({ vislevel: 25 });
    expect(walkExposure(p(50), 0, line(98, 102, 100), { list: [t] }).damage).toBeGreaterThan(0);
    expect(walkExposure(p(51), 0, line(98, 102, 100), { list: [t] }).damage).toBe(0);
    // In the Wilderness (engine Player.isInWilderness) the rule does not apply.
    const wild = threat({ vislevel: 25, x: 3100, z: 3600 });
    expect(walkExposure(p(90), 0, line(3098, 3102, 3600), { list: [wild] }).damage).toBeGreaterThan(0);
    // An aggressive_melee hunter (check_nottoostrong=off) hunts every combat level.
    expect(walkExposure(p(126), 0, line(98, 102, 100), { list: [threat({ tooStrong: false })] }).damage).toBeGreaterThan(0);
});

test('one hunter attacks at a time in a single-combat zone; all of them in a multi-combat zone', () => {
    // White Wolf Mountain zone 0_44_54_0_0 (content maps/multiway.csv) is 2816-2823, 3456-3463.
    expect(isMulti(0, 2820, 3460)).toBe(true);
    expect(isMulti(0, 3222, 3218)).toBe(false);
    const p = { combat: 3, hp: 10, defence: 1, foodHeal: 0, runTiles: 0 };
    const pair = (x: number, z: number) => [threat({ id: 1, x, z }), threat({ id: 2, x, z })];
    const single = walkExposure(p, 0, [{ x: 3222, z: 3218 }], { list: pair(3222, 3218) }).damage;
    const multi = walkExposure(p, 0, [{ x: 2820, z: 3460 }], { list: pair(2820, 3460) }).damage;
    expect(multi).toBeCloseTo(2 * single, 6);
});

test('run energy halves the time spent in a square while it lasts', () => {
    expect(runTiles(0)).toBe(0);
    expect(runTiles(100)).toBe(298); // 10000 / 67 running ticks, 2 tiles each
    const t = [threat({ x: 100, z: 100, r: 10 })], tiles = line(90, 110, 100);
    const walk = walkExposure({ combat: 3, hp: 10, defence: 1, foodHeal: 0, runTiles: 0 }, 0, tiles, { list: t }).damage;
    const run = walkExposure({ combat: 3, hp: 10, defence: 1, foodHeal: 0, runTiles: 100 }, 0, tiles, { list: t }).damage;
    expect(run).toBeCloseTo(walk / 2, 6);
});

test('the walk verdict: clear above the retreat line, eat with pack food, refuse with the heal short', () => {
    const e = { tiles: 10, damage: 8, maxHit: 4, zones: [] };
    // need = ceil(8 x 1.25 + retreatLine(4) = 4 + 2) = 16
    expect(walkVerdict({ combat: 3, hp: 16, defence: 1, foodHeal: 0, runTiles: 0 }, e)).toEqual({ verdict: 'clear', need: 16, needHeal: 0, eatFirst: 0 });
    expect(walkVerdict({ combat: 3, hp: 10, defence: 1, foodHeal: 6, runTiles: 0 }, e)).toEqual({ verdict: 'eat', need: 16, needHeal: 0, eatFirst: 0 });
    expect(walkVerdict({ combat: 3, hp: 10, defence: 1, foodHeal: 2, runTiles: 0 }, e)).toEqual({ verdict: 'refuse', need: 16, needHeal: 4, eatFirst: 0 });
});

test('at or under the floor line the walk eats first, and a refusal asks for the food that the start line and the need take together', () => {
    const e = { tiles: 10, damage: 8, maxHit: 4, zones: [] }; // need 16, floor line 2 x 4 = 8
    // 8 HP (on the line) with 60 heal of food: eat 1 heal first to start above the line, then walk.
    expect(walkVerdict({ combat: 3, hp: 8, maxHp: 30, defence: 1, foodHeal: 60, runTiles: 0 }, e)).toEqual({ verdict: 'eat', need: 16, needHeal: 0, eatFirst: 1 });
    // 3 HP, no food: the walk needs 16 - 3 = 13 heal; staging that much makes the next verdict `eat`.
    const short = walkVerdict({ combat: 3, hp: 3, maxHp: 30, defence: 1, foodHeal: 0, runTiles: 0 }, e);
    expect(short).toEqual({ verdict: 'refuse', need: 16, needHeal: 13, eatFirst: 6 });
    expect(walkVerdict({ combat: 3, hp: 3, maxHp: 30, defence: 1, foodHeal: short.needHeal, runTiles: 0 }, e).verdict).toBe('eat');
    // Damage 0.9 needs ceil(1.125 + 6) = 8, which 8 HP holds, but 8 is on the floor line: eat first, not clear.
    const light = { tiles: 2, damage: 0.9, maxHit: 4, zones: [] };
    expect(walkVerdict({ combat: 3, hp: 8, maxHp: 30, defence: 1, foodHeal: 12, runTiles: 0 }, light)).toEqual({ verdict: 'eat', need: 8, needHeal: 0, eatFirst: 1 });
    expect(walkVerdict({ combat: 3, hp: 9, maxHp: 30, defence: 1, foodHeal: 0, runTiles: 0 }, light).verdict).toBe('clear');
    // Two 4-hits at once in a multi-combat zone: the line is 16, over 12 base Hitpoints. No food lets it start above.
    expect(walkVerdict({ combat: 3, hp: 10, maxHp: 12, defence: 1, foodHeal: 60, runTiles: 0 }, { ...e, burst: 8 })).toEqual({ verdict: 'refuse', need: 16, needHeal: 0, eatFirst: 0 });
});

test('walkPath eats its pack food before a walk that must start above the floor line, and names no food short without an eater', async () => {
    let hp = 8, eats = 0, clicks = 0;
    const listeners = new Set<() => void>();
    const deps: PathDeps = {
        pos: () => ({ x: 3000, z: 3200, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: () => { clicks++; },
        interactLoc: () => {},
        locs: () => [],
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
        danger: () => hp <= 8
            ? { verdict: 'eat', start: false, summary: { zone: 'Wolf 1,1', damage: 0.9, need: 8, needHeal: 0, eatFirst: 9 - hp, floorLine: 8 } }
            : { verdict: 'clear', start: false, summary: { zone: 'Wolf 1,1', damage: 0.9, need: 8, needHeal: 0, eatFirst: 0, floorLine: 8 } },
        eat: async () => { eats++; hp += 3; return { success: true }; },
    };
    const timer = setInterval(() => { for (const l of [...listeners]) l(); }, 1);
    const r = await walkPath(deps, [{ x: 3030, z: 3200, tol: 1 }], { maxTicks: 2 });
    clearInterval(timer);
    expect(eats).toBe(1);
    expect(r.detail ?? '').not.toContain('walk danger');
    // Without an eater the walk is refused, and the text names no food short.
    hp = 8; clicks = 0;
    const { eat: _eat, ...noEater } = deps;
    const refused = await walkPath(noEater, [{ x: 3030, z: 3200, tol: 1 }]);
    expect(refused.detail).toContain('must eat above 8 Hitpoints before the walk');
    expect(refused.detail).not.toMatch(/needs \d+ heal/);
    expect(clicks).toBe(0);
});

test('eatBeforeWalk eats until the Hitpoints are above the line, and fails when the food runs out', async () => {
    const fake = (hp: number, pieces: number, heal = 4) => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const s: any = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            sdk: { getState: () => ({ tick, player: { hp } }), onStateUpdate: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); } },
            bot: { walkTo: async () => ({}), interactLoc: async () => ({}), eatFood: async () => pieces-- > 0 ? (hp += heal, { success: true }) : { success: false } },
        };
        const timer = setInterval(() => { tick++; for (const l of [...listeners]) l(); }, 1);
        return { s, stop: () => clearInterval(timer), hp: () => hp };
    };
    const a = fake(3, 5);
    expect(await eatBeforeWalk(a.s, 8)).toBe(true);
    expect(a.hp()).toBe(11);
    a.stop();
    const b = fake(3, 1);
    expect(await eatBeforeWalk(b.s, 8)).toBe(false);
    b.stop();
    // One refused bite with seven salmon in the pack must not end the trip at 59 HP.
    const c = fake(59, 7, 10);
    const state = c.s.sdk.getState;
    c.s.sdk.getState = () => ({ ...state(), inventory: [{ id: 329, count: 1, optionsWithIndex: [{ text: 'Eat' }] }] });
    const eat = c.s.bot.eatFood;
    let tries = 0;
    c.s.bot.eatFood = () => ++tries === 1 ? { success: false } : eat();
    try {
        expect(await eatBeforeWalk(c.s, 79)).toBe(true);
        expect(c.hp()).toBe(89);
        expect(tries).toBe(4);
        tries = 0;
        c.s.bot.eatFood = () => { tries++; return { success: false }; };
        expect(await eatBeforeWalk(c.s, 90)).toBe(false);
        expect(tries).toBe(2);
        tries = 0;
        expect(await eatBeforeWalk(c.s, 90, () => tries > 0)).toBe(false);
        expect(tries).toBe(1);
    } finally { c.stop(); }
});

test('the hard-closure catalog reads the npc-hunters table: kinds outside the three old hunt modes are in it', () => {
    const names = new Set(loadHunters().map(h => h.name));
    for (const n of ['Jungle spider', 'King black dragon', 'Monkey Zombie', 'Rocks']) expect([n, names.has(n)]).toEqual([n, true]);
    const ids = new Set(loadHunters().map(h => h.id));
    for (const id of npcHunters().keys()) if (walkThreats().some(t => t.id === id)) expect(ids.has(id)).toBe(true);
    // The too-strong flag of the table decides the 2 x vislevel rule.
    const kbd = loadHunters().find(h => h.name === 'King black dragon')!;
    expect(kbd.tooStrong).toBe(npcHunters().get(kbd.id!)!.tooStrong);
    const jail = loadHunters().find(h => h.name === 'Jail guard')!;
    expect(jail.tooStrong).toBe(false);
    expect(hunts(jail, 126)).toBe(true);
});

test('the walk floor line is the HP floor line of the burst, and only food the HP floor eats counts', () => {
    const e = { tiles: 1, damage: 1, maxHit: 3, burst: 9, zones: [] };
    expect(walkFloorLine(e)).toBe(floorLine(9));
    expect(walkFloorLine({ ...e, burst: undefined })).toBe(floorLine(3));
    expect(foodHealOf('lobster')).toBe(12);
    expect(foodHealOf('cake')).toBe(12); // three bites of 4
    expect(foodHealOf('logs')).toBeUndefined();
    expect(walkProfile({ skills: { hitpoints: 10 }, counts: { lobster: 2, logs: 5 } }).foodHeal).toBe(24);
});

test('Catherby to Taverley: a combat-50, 67 HP account with no food must carry food over White Wolf Mountain; a strong one keeps the pass', () => {
    pf.initPathfinding();
    const reach = npcReach(grid, pf.getDoorAt);
    const open = pf.findLongPath(0, CATHERBY.x, CATHERBY.z, TAVERLEY.x, TAVERLEY.z, 500);
    const tiles = cornerTiles(CATHERBY, open);
    expect(tiles.at(-1)).toEqual(TAVERLEY);

    const spit = walkProfile(SPIT, { energy: 100 }), e = walkExposure(spit, 0, tiles, { reach });
    expect(e.zones.some(z => z.name === 'Big Wolf')).toBe(true);
    expect(e.zones.some(z => z.name === 'Wolf')).toBe(true);
    expect(walkVerdict(spit, e).verdict).toBe('refuse');
    // No way round on foot inside the bound: the walk keeps the pass, and no route search found a safe one.
    const planned = planAroundHarm(grid, spit, 0, CATHERBY, TAVERLEY, 32, () => pf.findLongPath(0, CATHERBY.x, CATHERBY.z, TAVERLEY.x, TAVERLEY.z, 500), { reach });
    expect(cornerTiles(CATHERBY, planned).length).toBe(tiles.length);
    const decision = routeDanger(spit, { cost: tiles.length, exposure: e }, null);
    expect(decision.action).toBe('refuse');
    // With a pack of lobsters (heal 12) that covers the need, and 67 HP above the HP floor's line of the pass's
    // multi-combat burst, the walk eats on the way: the floor eats at that line with no script attack.
    const fed = walkProfile({ ...SPIT, counts: { lobster: 20 } }, { energy: 100 }), fe = walkExposure(fed, 0, tiles, { reach });
    expect(walkFloorLine(fe)).toBeLessThan(67);
    expect(routeDanger(fed, { cost: tiles.length, exposure: fe }, null).action).toBe('eat');
    // At 60 HP the same burst can land under the line before the floor eats: refused with the same food.
    expect(routeDanger({ ...fed, hp: 60 }, { cost: tiles.length, exposure: fe }, null).action).toBe('refuse');
    // A safe route inside the bound is taken.
    const safe = { cost: tiles.length + 100, exposure: { tiles: 0, damage: 0, maxHit: 0, zones: [] } };
    expect(routeDanger(spit, { cost: tiles.length, exposure: e }, safe).action).toBe('detour');

    // Combat 126 is above 2 x the wolves' vislevel: only the big wolf hunts it, and the walk stays on the short pass.
    const strong = walkProfile(STRONG, { energy: 100 }), se = walkExposure(strong, 0, tiles, { reach });
    expect(se.zones.every(z => z.name === 'Big Wolf')).toBe(true);
    expect(walkVerdict(strong, se).verdict).toBe('clear');
    const kept = planAroundHarm(grid, strong, 0, CATHERBY, TAVERLEY, 32, () => pf.findLongPath(0, CATHERBY.x, CATHERBY.z, TAVERLEY.x, TAVERLEY.z, 500), { reach });
    expect(cornerTiles(CATHERBY, kept).length).toBe(tiles.length);
    expect(routeDanger(strong, { cost: tiles.length, exposure: se }, { cost: tiles.length + 104, exposure: { tiles: 0, damage: 0, maxHit: 0, zones: [] } }).action).toBe('clear');
}, 120_000);

test('Karamja: a 10 HP walker past the scorpions is refused with no food and eats with shrimps', () => {
    pf.initPathfinding();
    const reach = npcReach(grid, pf.getDoorAt), from = { x: 2954, z: 3147 }, to = { x: 2855, z: 3168 };
    const tiles = cornerTiles(from, pf.findLongPath(0, from.x, from.z, to.x, to.z, 500));
    const bare = walkProfile({ skills: { hitpoints: 10 }, counts: {} }), e = walkExposure(bare, 0, tiles, { reach });
    expect(e.zones.some(z => z.name === 'Scorpion')).toBe(true);
    expect(walkVerdict(bare, e).verdict).toBe('refuse');
    const fed = walkProfile({ skills: { hitpoints: 10 }, counts: { shrimp: 5 } });
    expect(walkFloorLine(e)).toBeLessThan(10);
    expect(walkVerdict(fed, walkExposure(fed, 0, tiles, { reach })).verdict).toBe('eat');
}, 120_000);

test('a route search that avoids harm closes the White Wolf Mountain squares and keeps the start square open', () => {
    const closed = new Set(routeHarmSet(50));
    expect(closed.has(pack(0, 2840, 3497))).toBe(true); // the big wolf's spawn
    expect(new Set(routeHarmSet(126)).has(pack(0, 2836, 3495))).toBe(true); // the big wolf's square holds this wolf spawn
    const keep = routeHarmKeep(50, [{ x: 2840, z: 3497, level: 0 }, { x: 2895, z: 3445, level: 0 }]);
    expect(keep.tiles.some(t => t.x === 2840 && t.z === 3497)).toBe(true);
    expect(keep.key).toContain('2840,3497');
    expect(huntersNear(126, 0, { minX: 3200, maxX: 3240, minZ: 3200, maxZ: 3240 })).toBe(false); // Lumbridge
});

test('a safe route search names the zones that make a walk unsafe, worst first, until the rest is clear', () => {
    const p = walkProfile({ skills: { hitpoints: 10, defence: 1 }, counts: {} } as any);
    const zone = (id: number, x: number, damage: number, maxHit: number) => ({ id, name: `N${id}`, x, z: 100, level: 0, tiles: 10, damage, maxHit });
    // Two guards (3.2 each, max hit 3) and two spiders (0.7, max hit 1): closing the guards leaves 1.4 damage, clear.
    const e = { tiles: 40, damage: 7.8, maxHit: 3, burst: 6, zones: [zone(917, 1, 3.2, 3), zone(917, 2, 3.2, 3), zone(59, 3, 0.7, 1), zone(59, 4, 0.7, 1)] };
    expect(harmSpawns(p, e)).toEqual([{ id: 917, x: 1, z: 100, level: 0 }, { id: 917, x: 2, z: 100, level: 0 }]);
    // Nothing leaves the rest clear: every zone is named, each spawn once.
    const all = harmSpawns(p, { ...e, damage: 40, zones: [zone(1, 1, 20, 9), zone(1, 1, 10, 9), zone(2, 2, 10, 9)] });
    expect(all).toEqual([{ id: 1, x: 1, z: 100, level: 0 }, { id: 2, x: 2, z: 100, level: 0 }]);
    // Three multi-combat zones (max hit 3, 1 damage each): with one closed the other two land together (burst 6, floor
    // line 12 over 10 HP), so two are named.
    const multi = (x: number) => ({ ...zone(1, x, 1, 3), multi: true });
    expect(harmSpawns(p, { tiles: 30, damage: 3, maxHit: 3, burst: 9, zones: [multi(1), multi(2), multi(3)] }).map(s => s.x)).toEqual([1, 2]);
    const list = [threat({ id: 917, x: 1, z: 100 }), threat({ id: 917, x: 2, z: 100 }), threat({ id: 59, x: 3, z: 100 })];
    expect(harmThreats(true, list)).toEqual({ list, key: 'all' });
    const named = harmThreats([{ id: 917, x: 2, z: 100, level: 0 }, { id: 917, x: 1, z: 100, level: 0 }], list);
    expect(named.list).toEqual(list.slice(0, 2));
    expect(named.key).toBe('0,1,100,917;0,2,100,917');
});

test('Lumbridge to Draynor bank: closing every hunter shuts the castle grounds in; closing the named jail guards leaves a way', () => {
    pf.initPathfinding();
    setDangerDoorAt(pf.getDoorAt);
    const from = { x: 3222, z: 3218, level: 0 }, to = { x: 3092, z: 3243, level: 0 };
    const acct = { skills: { attack: 1, strength: 1, defence: 1, hitpoints: 10 }, varps: {}, items: [], counts: {} };
    const p = walkProfile(acct, { energy: 100 });
    const spawns = harmSpawns(p, walkExposure(p, 0, cornerTiles(from, pf.findLongPath(0, from.x, from.z, to.x, to.z, 500)), { reach: npcReach(grid, pf.getDoorAt) }));
    expect(spawns.length).toBeGreaterThan(0);
    expect(spawns.every(s => [917, 447, 448, 449].includes(s.id))).toBe(true); // Jail guards (draynor.npc)
    const end = (avoidHarm: true | typeof spawns) => {
        const c = guardRoute(grid, { ...acct, avoidHarm }, [from, to], () => cornersOf(pf.findLongPath(0, from.x, from.z, to.x, to.z, 500)));
        const last = c?.[c.length - 1];
        return last ? Math.max(Math.abs(last.x - to.x), Math.abs(last.z - to.z)) : Infinity;
    };
    expect(end(true)).toBeGreaterThan(1);
    expect(end(spawns)).toBe(0);
}, 120_000);

test('a walk past the Falador-Port Sarim highwaymen goes round them through the SDK findPath', async () => {
    pf.initPathfinding();
    const from = { x: 2965, z: 3380 }, to = { x: 3012, z: 3210 };
    const state = {
        player: { worldX: from.x, worldZ: from.z, level: 0, runEnergy: 100, runWeight: 0 },
        skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10 }, { name: 'Attack', level: 1 }, { name: 'Strength', level: 1 }, { name: 'Defence', level: 1 }],
        inventory: [], equipment: [], nearbyLocs: [], nearbyNpcs: [],
    };
    const raw: any = { getState: () => state, findPath: (x: number, z: number) => pf.findLongPath(0, from.x, from.z, x, z, 500) };
    const plain = cornerTiles(from, raw.findPath(to.x, to.z));
    const reach = npcReach(grid, pf.getDoorAt), p = walkProfile({ skills: { hitpoints: 10 }, counts: {} }, { energy: 100 });
    expect(walkExposure(p, 0, plain, { reach }).zones.some(z => z.name === 'Highwayman')).toBe(true);
    await installDoorPolicy(raw);
    const round = cornerTiles(from, raw.findPath(to.x, to.z));
    expect(round.at(-1)).toEqual(to);
    expect(walkExposure(p, 0, round, { reach }).damage).toBeLessThan(walkExposure(p, 0, plain, { reach }).damage);
    expect(round.length).toBeLessThanOrEqual(plain.length + 20);
}, 120_000);

test('walkPath does not start a walk that the harm check refuses, and starts one that begins in reach', async () => {
    let clicks = 0;
    const deps = (start: boolean): PathDeps => ({
        pos: () => ({ x: 3000, z: 3200, level: 0 }),
        onTick: () => () => {},
        walk: () => { clicks++; },
        interactLoc: () => {},
        locs: () => [],
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
        danger: () => ({ verdict: 'refuse', start, summary: { zone: 'Big Wolf 2840,3497', damage: 40, need: 60, needHeal: 20 } }),
    });
    const r = await walkPath(deps(false), [{ x: 3030, z: 3200, tol: 1 }]);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain('walk danger from 3000,3200,0: route danger to 3030,3200,0: Big Wolf 2840,3497 needs 20 heal');
    expect(clicks).toBe(0);
    const ac = new AbortController();
    const p = walkPath(deps(true), [{ x: 3030, z: 3200, tol: 1 }], { signal: ac.signal, maxTicks: 1 });
    ac.abort();
    const going = await p;
    expect(going.detail ?? '').not.toContain('walk danger');
});

test('the first short leg after login detours around Guard dogs from Ardougne bank to the church altar', async () => {
    pf.initPathfinding();
    const from = { x: 2615, z: 3332 }, to = { x: 2617, z: 3308, level: 0 };
    const state = {
        player: { worldX: from.x, worldZ: from.z, level: 0, hp: 10, maxHp: 10, runEnergy: 100, runWeight: 0 },
        skills: ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Prayer'].map((name, i) => ({
            // Base Prayer 4: the prayer guard cannot pray Protect from Melee (43), so the Guard dogs' melee counts.
            name, level: [83, 83, 1, 10, 4][i], baseLevel: [83, 83, 1, 10, 4][i],
        })),
        prayers: { prayerPoints: 4, activePrayers: [] }, inventory: [], equipment: [], nearbyLocs: [], nearbyNpcs: [],
    };
    const sdk = {
        getState: () => state,
        findPath: (x: number, z: number) => pf.findLongPath(0, from.x, from.z, x, z, 500),
    };
    const p = walkProfile({ skills: { attack: 83, strength: 83, defence: 1, hitpoints: 10, prayer: 4 }, counts: {} }, { energy: 100 });
    const reach = npcReach(grid, pf.getDoorAt);
    const bare = walkExposure(p, 0, cornerTiles(from, sdk.findPath(to.x, to.z)), { reach });
    expect(bare.zones.some(z => z.name === 'Guard dog')).toBe(true);
    expect(walkVerdict(p, bare).verdict).toBe('refuse');
    let tick = () => {}, path: { x: number; z: number }[] = [];
    const result = await walkRoute({
        sdk, tick: () => 0, onTick(cb) { tick = cb; return () => {}; },
        bot: {
            async walkTo(x, z) {
                path = cornerTiles(from, sdk.findPath(x, z));
                Object.assign(state.player, { worldX: path.at(-1)?.x, worldZ: path.at(-1)?.z });
                tick();
            },
            async interactLoc() {},
        },
    }, [{ kind: 'walk', to }], { maxRetriesPerLeg: 1 });
    expect(result.ok).toBe(true);
    expect(path.at(-1)).toMatchObject({ x: to.x, z: to.z });
    expect(walkExposure(p, 0, path, { reach }).damage).toBe(0);
});

test('Ardougne north bank to market: routeHarm prices the planAroundHarm detour around the Guard dogs instead of refusing with needs 0 heal', async () => {
    pf.initPathfinding();
    const reach = npcReach(grid, pf.getDoorAt);
    const from = { x: 2618, z: 3332, level: 0 }, to = { x: 2655, z: 3283, level: 0 };
    const acct = { skills: { attack: 1, strength: 1, defence: 1, hitpoints: 10 }, varps: {}, items: ['trout'], counts: { trout: 2 }, coins: 0 };
    const p = walkProfile(acct, { energy: 100 });
    // The bare open path walks past the Guard dogs (max hit 5, floor line 10 >= 10 HP -> refuse with needHeal 0).
    const open = pf.findLongPath(0, from.x, from.z, to.x, to.z, 500);
    const bareExp = walkExposure(p, 0, cornerTiles(from, open), { reach });
    expect(bareExp.zones.some(z => z.name === 'Guard dog')).toBe(true);
    expect(walkVerdict(p, bareExp)).toMatchObject({ verdict: 'refuse', needHeal: 0 });
    // routeHarm measures the detoured walk path (planAroundHarm), which avoids the Guard dogs with 0 damage.
    const prevService = process.env.ROUTE_SERVICE;
    process.env.ROUTE_SERVICE = '0';
    try {
        const plan = { cost: 101, legs: [{ kind: 'walk' as const, to }] };
        const fakeWalker: any = { sdk: { getState: () => ({ player: { runEnergy: 100, runWeight: 0, maxHp: 10 } }) } };
        const res = await routeHarm(fakeWalker, from, to, acct, plan, async () => plan);
        expect(res.action).toBe('clear');
    } finally {
        if (prevService === undefined) delete process.env.ROUTE_SERVICE;
        else process.env.ROUTE_SERVICE = prevService;
    }
}, 120_000);

test('Lumbridge to Draynor bank: routeHarm prices the walk round the deadly jail guards, not the bare path through them', async () => {
    pf.initPathfinding();
    const reach = npcReach(grid, pf.getDoorAt);
    const from = { x: 3222, z: 3218, level: 0 }, to = { x: 3092, z: 3243, level: 0 };
    const acct = { skills: { attack: 1, strength: 1, defence: 1, hitpoints: 10 }, varps: {}, items: [], counts: {}, coins: 0 };
    const p = walkProfile(acct, { energy: 100 });
    // The bare path crosses a jail guard at the jail (max hit 3): 11 Hitpoints are needed over 10.
    const bareExp = walkExposure(p, 0, cornerTiles(from, pf.findLongPath(0, from.x, from.z, to.x, to.z, 500)), { reach });
    expect(bareExp.zones[0]!.name).toBe('Jail guard');
    expect(walkVerdict(p, bareExp)).toMatchObject({ verdict: 'refuse', need: 11, needHeal: 1 });
    const prevService = process.env.ROUTE_SERVICE;
    process.env.ROUTE_SERVICE = '0';
    try {
        const plan = { cost: 169, legs: [{ kind: 'walk' as const, to }] };
        const fakeWalker: any = { sdk: { getState: () => ({ player: { runEnergy: 100, runWeight: 0, maxHp: 10 } }) } };
        const res = await routeHarm(fakeWalker, from, to, acct, plan, async () => null);
        expect(res.action).toBe('clear');
    } finally {
        if (prevService === undefined) delete process.env.ROUTE_SERVICE;
        else process.env.ROUTE_SERVICE = prevService;
    }
}, 120_000);

test('restBeforeWalk waits for one or two Hitpoints, and leaves a longer wait, a full account and a hit refused', async () => {
    const rest = async (hp: number, maxHp: number, needHeal: number, at: (tick: number) => number) => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const s: any = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            sdk: { getState: () => ({ tick, player: { hp: hp + at(tick), maxHp } }), onStateUpdate: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); } },
            bot: { walkTo: async () => ({}), interactLoc: async () => ({}) },
        };
        const timer = setInterval(() => { tick += 5; for (const l of [...listeners]) l(); }, 1);
        try { return { ok: await restBeforeWalk(s, needHeal), ticks: tick }; } finally { clearInterval(timer); }
    };
    const natural = (tick: number) => Math.floor(tick / 100);
    // A fresh account at 9 of 10 with a bear on its way (10 needed), and no food in the pack or the bank.
    expect(await rest(9, 10, 1, natural)).toEqual({ ok: true, ticks: 100 });
    expect(await rest(20, 30, 2, natural)).toEqual({ ok: true, ticks: 200 });
    expect(await rest(20, 30, 3, natural)).toEqual({ ok: false, ticks: 0 });
    expect(await rest(10, 10, 1, natural)).toEqual({ ok: false, ticks: 0 });
    expect((await rest(9, 10, 1, tick => tick >= 40 ? -1 : 0)).ok).toBe(false);
    expect((await rest(9, 10, 1, () => 0)).ok).toBe(false);
});

test('restBeforeWalk ends when the session ends: no tick and no Hitpoint comes after a lost connection', async () => {
    const s: any = {
        tick: () => 7, ended: Promise.resolve({ reason: 'connection lost' }), onTick: () => () => {},
        sdk: { getState: () => ({ tick: 7, player: { hp: 9, maxHp: 10 } }), onStateUpdate: () => () => {} },
    };
    let gone = false;
    const rested = await Promise.race([restBeforeWalk(s, 1, () => gone), new Promise(resolve => setTimeout(() => resolve('still waits'), 1500))]);
    gone = true;
    expect(rested).toBe(false);
});

test('food staging takes the highest heal first within the free slots and 20 pieces', () => {
    const heal = (n: string) => ({ lobster: 12, trout: 7, shrimps: 3 } as Record<string, number>)[n];
    expect(foodToTake({ coins: 0, items: { trout: 50, lobster: 3, logs: 9 } }, 40, 28, heal)).toEqual({ lobster: 3, trout: 1 });
    expect(foodToTake({ coins: 0, items: { shrimps: 100 } }, 60, 28, heal)).toEqual({ shrimps: 20 });
    expect(foodToTake({ coins: 0, items: { shrimps: 100 } }, 61, 28, heal)).toBeNull();
    expect(foodToTake({ coins: 0, items: { lobster: 10 } }, 60, 2, heal)).toBeNull();
    expect(walkThreats().length).toBeGreaterThan(0);
});

import { stateWalkProfile } from '../src/danger';

test('stateWalkProfile uses base combatLevel and skips single-style threats matching active protection prayers', () => {
    const drainedAcct = {
        skills: { hitpoints: 40, defence: 1, attack: 1, strength: 1, prayer: 10 },
        baseSkills: { hitpoints: 99, defence: 99, attack: 99, strength: 99, prayer: 99 },
        combatLevel: 126,
        counts: {},
    };
    const pMelee = stateWalkProfile(drainedAcct, { runEnergy: 100, runWeight: 0, maxHp: 99 }, { activePrayers: Array.from({ length: 15 }, (_, i) => i === 14), prayerPoints: 10 });
    expect(pMelee.combat).toBe(126);
    expect(pMelee.hp).toBe(40);
    expect(pMelee.protectedMelee).toBe(true);
    expect(pMelee.protectedMagic).toBeUndefined();
    expect(pMelee.protectedRanged).toBeUndefined();

    const noPts = stateWalkProfile(drainedAcct, { runEnergy: 100, runWeight: 0, maxHp: 99 }, { activePrayers: Array.from({ length: 15 }, (_, i) => i === 14), prayerPoints: 0 });
    expect(noPts.protectedMelee).toBeUndefined();

    // Single-style ranged (Monkey Archer 1457) skipped by Protect from Missiles (13); single-style magic (Wizard 13)
    // skipped by Protect from Magic (12); multi-style (Black dragon 54) NOT skipped by Protect from Magic alone.
    const archer = threat({ id: 1457, name: 'Monkey Archer', distant: true });
    const wizard = threat({ id: 13, name: 'Wizard', distant: true });
    const dragon = threat({ id: 54, name: 'Black dragon', vislevel: 227, distant: true });
    const pRanged = stateWalkProfile(drainedAcct, { maxHp: 99 }, { activePrayers: Array.from({ length: 15 }, (_, i) => i === 13), prayerPoints: 10 });
    const pMagic = stateWalkProfile(drainedAcct, { maxHp: 99 }, { activePrayers: Array.from({ length: 15 }, (_, i) => i === 12), prayerPoints: 10 });

    expect(walkExposure(pRanged, 0, line(98, 102, 100), { list: [archer] }).damage).toBe(0);
    expect(walkExposure(pMagic, 0, line(98, 102, 100), { list: [wizard] }).damage).toBe(0);
    expect(walkExposure(pMagic, 0, line(98, 102, 100), { list: [dragon] }).damage).toBeGreaterThan(0);
});

test('Death Plateau (troll & eadgar): stationary guards and rock-blocked throwers do not sum burst=93 across the valley choke', () => {
    pf.initPathfinding();
    const reach = npcReach(grid, pf.getDoorAt);
    const pTroll = walkProfile(STRONG, { energy: 100 });
    const pEadgar = walkProfile(STRONG, { energy: 100, protectedRanged: true });

    for (const from of [{ x: 2896, z: 3529 }, { x: 2897, z: 3428 }]) {
        const tiles = cornerTiles(from, pf.findLongPath(0, from.x, from.z, 2880, 3593, 500));
        const eTroll = walkExposure(pTroll, 0, tiles, { reach });
        expect(walkFloorLine(eTroll)).toBeLessThan(99);
        expect(walkVerdict(pTroll, eTroll).verdict).toBe('clear');

        const eEadgar = walkExposure(pEadgar, 0, tiles, { reach });
        expect(walkFloorLine(eEadgar)).toBeLessThan(99);
        expect(walkVerdict(pEadgar, eEadgar).verdict).toBe('clear');
    }

    const upperTiles = cornerTiles({ x: 2880, z: 3596 }, pf.findLongPath(0, 2880, 3596, 2856, 3611, 500));
    expect(walkVerdict(pTroll, walkExposure(pTroll, 0, upperTiles, { reach })).verdict).toBe('clear');
    expect(walkExposure(pEadgar, 0, upperTiles, { reach }).damage).toBe(0);
}, 120_000);

// qp-mid-skilling (master route chain 50253778071 seed 9): a Prayer 47 account with 72 points and no food, prayer off in
// the state between the guard's flicks, was refused the White Wolf Mountain pass (WALK_DANGER refuse, Big Wolf).
test('the walk profile counts the prayer guard\'s Protect from Melee, so melee wolves no longer close the pass', () => {
    pf.initPathfinding();
    const reach = npcReach(grid, pf.getDoorAt);
    const tiles = cornerTiles(CATHERBY, pf.findLongPath(0, CATHERBY.x, CATHERBY.z, TAVERLEY.x, TAVERLEY.z, 500));
    const acct = { ...SPIT, skills: { ...SPIT.skills, hitpoints: 48 }, baseSkills: { ...SPIT.skills }, combatLevel: 50 };
    const off = { activePrayers: Array.from({ length: 15 }, () => false), prayerPoints: 72 };
    const guarded = stateWalkProfile(acct, { runEnergy: 100, runWeight: 0, maxHp: 67 }, off);
    expect(guarded.protectedMelee).toBe(true);
    const e = walkExposure(guarded, 0, tiles, { reach });
    expect(e.zones.some(z => z.name === 'Big Wolf')).toBe(false);
    expect(walkVerdict(guarded, e).verdict).not.toBe('refuse');
    // No points, or base Prayer under 43: no protection, and the pass stays refused without food.
    expect(stateWalkProfile(acct, { maxHp: 67 }, { ...off, prayerPoints: 0 }).protectedMelee).toBeUndefined();
    const low = { ...acct, skills: { ...acct.skills, prayer: 40 }, baseSkills: { ...acct.baseSkills, prayer: 40 } };
    const bare = stateWalkProfile(low, { runEnergy: 100, runWeight: 0, maxHp: 67 }, off);
    expect(bare.protectedMelee).toBeUndefined();
    expect(walkVerdict(bare, walkExposure(bare, 0, tiles, { reach })).verdict).toBe('refuse');
});
