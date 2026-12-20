import { expect, test } from 'bun:test';
import { CAGED, combatLevel, cornerTiles, dangerTiles, deadly, escapeTiles, guardWalk, inWilderness, liveHunters, loadHunters, parseHunter } from '../src/danger';
import { createWorld, routeFares, type PathLength } from '../src/world';
import type { Travel } from '../src/travel';

const wolf = parseHunter({ name: 'White wolf', combat: 25, spawns: [{ x: 100, z: 100, level: 0 }] }, 'wanderrange=3\nattack=20\nhuntrange=2\nhuntmode=cowardly')!;

test('a cowardly wolf kills an 11 HP account and ignores a combat-70 one', () => {
    expect(wolf.reach).toBe(5);
    expect(combatLevel({ hitpoints: 11 })).toBe(3);
    expect(deadly(wolf, 3, 11)).toBe(true);
    expect(deadly(wolf, combatLevel({ attack: 70, strength: 70, defence: 70, hitpoints: 70 }), 70)).toBe(false);
    const box = { minX: 0, maxX: 200, minZ: 0, maxZ: 200 };
    expect(dangerTiles({ skills: { hitpoints: 11 }, varps: {}, items: [] }, 0, box, [wolf]).length).toBe(13 * 13);
});

test('an account inside a danger square may walk out through that square only', () => {
    const weak = { skills: { hitpoints: 11 }, varps: {}, items: [] };
    expect(escapeTiles(weak, { x: 103, z: 98, level: 0 }, [wolf]).length).toBe(13 * 13);
    expect(escapeTiles(weak, { x: 120, z: 100, level: 0 }, [wolf])).toEqual([]);
    expect(escapeTiles(weak, { x: 103, z: 98, level: 1 }, [wolf])).toEqual([]);
});

test('a caged monster closes no ground: the Wizards\' Tower lesser demon', () => {
    const demon = loadHunters().filter(h => h.name === 'Lesser demon');
    expect(demon.length).toBeGreaterThan(0);
    for (const h of demon) for (const c of CAGED) expect(h.spawns.some(s => s.x === c.x && s.z === c.z && s.level === c.level)).toBe(false);
    const weak = { skills: { attack: 69, strength: 1, defence: 1, hitpoints: 37, magic: 99 }, varps: {}, items: [] };
    expect(dangerTiles(weak, 2, { minX: 3100, maxX: 3120, minZ: 3150, maxZ: 3170 }).length).toBe(0);
});

test('a monster without a hunt mode is no danger', () => {
    expect(parseHunter({ name: 'Man', combat: 2, spawns: [{ x: 1, z: 1, level: 0 }] }, 'wanderrange=5')).toBeNull();
});

test('one boat needs one fare; two boats need both fares', () => {
    const boat: Travel = { id: 'b', kind: 'boat', name: 'A to B', from: { x: 0, z: 0, level: 0 }, to: { x: 1000, z: 0, level: 0 }, coins: 30, needs: [], runes: [], run: { how: 'npc', npc: 'Captain', op: 1, options: [], deck: true }, cost: 40 };
    // Walks are free within 50 tiles; the two docks are 1000 tiles apart.
    const pathLength: PathLength = (a, b, _bl, tol) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= 50 ? Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - tol) : null;
    const w = createWorld({ transports: [], doors: [], travel: [boat], pathLength });
    const from = { x: 10, z: 0, level: 0 }, to = { x: 1010, z: 0, level: 0 };
    expect(w.route(from, to, { skills: {}, varps: {}, items: [], coins: 29 }).ok).toBe(false);
    const r = w.route(from, to, { skills: {}, varps: {}, items: [], coins: 30 });
    expect(r.ok && r.legs.map(l => l.kind)).toEqual(['walk', 'travel', 'walk']);
    const second: Travel = { ...boat, id: 'c', name: 'B to C', from: { x: 1000, z: 0, level: 0 }, to: { x: 2000, z: 0, level: 0 } };
    const two = createWorld({ transports: [], doors: [], travel: [boat, second], pathLength });
    expect(two.route(from, { x: 2010, z: 0, level: 0 }, { skills: {}, varps: {}, items: [], coins: 59 }).ok).toBe(false);
    expect(two.route(from, { x: 2010, z: 0, level: 0 }, { skills: {}, varps: {}, items: [], coins: 60 }).ok).toBe(true);
});

test('three paid crossings require their complete fare even when each retry edge is affordable', () => {
    const dock = (x: number) => ({ x, z: 0, level: 0 });
    const boats: Travel[] = [0, 1, 2].map(i => ({
        id: `boat-${i}`, kind: 'boat', name: `Dock ${i} to ${i + 1}`, from: dock(i * 1000), to: dock((i + 1) * 1000),
        coins: 30, needs: [], runes: [], run: { how: 'npc', npc: 'Captain', op: 1, options: [], deck: true }, cost: 40,
    }));
    const pathLength: PathLength = (a, b) => a.x === b.x && a.z === b.z ? 0 : null;
    const world = createWorld({ transports: [], doors: [], travel: boats, pathLength });
    for (const coins of [0, 29, 30, 59, 60, 89]) {
        expect(world.route(dock(0), dock(3000), { skills: {}, varps: {}, items: [], coins })).toEqual({ ok: false, reason: 'no_route' });
    }
    for (const coins of [90, 91]) {
        const route = world.route(dock(0), dock(3000), { skills: {}, varps: {}, items: [], coins });
        expect(route.ok).toBe(true);
        if (route.ok) {
            expect(routeFares(route.legs)).toBe(90);
            expect(route.legs.filter(l => l.kind === 'travel')).toHaveLength(3);
        }
    }
});

test('affordable fallback and cheaper walking routes keep their existing selection', () => {
    const tile = (x: number) => ({ x, z: 0, level: 0 });
    const boat = (id: string, from: number, to: number, coins: number, cost: number): Travel => ({
        id, kind: 'boat', name: id, from: tile(from), to: tile(to), coins, cost, needs: [], runes: [],
        run: { how: 'npc', npc: 'Captain', op: 1, options: [], deck: true },
    });
    const island: PathLength = (a, b) => a.x === b.x ? 0 : null;
    // The cheapest first-pass route costs 50 + 20 coins. The retry drops the 50-coin edge and keeps the affordable 30 + 30 route.
    const world = createWorld({ transports: [], doors: [], pathLength: island, travel: [
        boat('expensive-first', 0, 1000, 50, 40), boat('expensive-second', 1000, 2000, 20, 40),
        boat('affordable-first', 0, 3000, 30, 60), boat('affordable-second', 3000, 2000, 30, 60),
    ] });
    const account = { skills: {}, varps: {}, items: [], coins: 60 };
    const fallback = world.route(tile(0), tile(2000), account);
    expect(fallback.ok).toBe(true);
    if (fallback.ok) {
        expect(routeFares(fallback.legs)).toBe(60);
        expect(fallback.legs.filter(l => l.kind === 'travel').map(l => l.travel.id)).toEqual(['affordable-first', 'affordable-second']);
    }
    const walking = createWorld({ transports: [], doors: [], pathLength: (a, b) => Math.abs(a.x - b.x), travel: [boat('unneeded', 0, 20, 30, 40)] });
    const direct = walking.route(tile(0), tile(20), { ...account, coins: 0 });
    expect(direct.ok).toBe(true);
    if (direct.ok) { expect(routeFares(direct.legs)).toBe(0); expect(direct.cost).toBe(20); }
});

test('a live Karamja scorpion is a hunter to dodge for an HP 10 account, though not deadly', () => {
    const scorpion = loadHunters().find(h => h.name === 'Scorpion' && h.combat === 14)!;
    expect(scorpion.id).toBe(107);
    expect(scorpion.hunt).toBe(2);
    expect(deadly(scorpion, 3, 10)).toBe(false);
    const seen = [{ id: 107, name: 'Scorpion', x: 2869, z: 3175, tileX: 2868, tileZ: 3174, size: 2, hp: 17 }, { id: 557, name: 'Wydin', x: 3014, z: 3204 }];
    expect(liveHunters(seen, { skills: { hitpoints: 10 } })).toEqual([{ x: 2868, z: 3174, r: 5, name: 'Scorpion', id: 107 }]);
    expect(liveHunters([{ ...seen[0]!, hp: 0 }], { skills: { hitpoints: 10 } })).toEqual([]);
    // A combat-46 account is more than twice the scorpion's level: a cowardly monster leaves it alone.
    expect(liveHunters(seen, { skills: { attack: 40, strength: 40, defence: 40, hitpoints: 40 } })).toEqual([]);
});

import { deadlyTo, meleeOnly, PROTECT_MELEE_LEVEL } from '../src/danger';
test('Protect from Melee opens the ground of melee-only hunters, not of ranged or magic ones', () => {
    const dog = parseHunter({ id: 99001, name: 'Guard dog', combat: 44, spawns: [{ x: 100, z: 100, level: 0 }] }, 'huntmode=cowardly')!;
    const archer = parseHunter({ id: 99002, name: 'Archer', combat: 44, spawns: [{ x: 100, z: 100, level: 0 }] }, 'huntmode=ranged')!;
    const styles = new Map<number, readonly string[]>([[99002, ['ranged']]]);
    expect(meleeOnly(dog, styles)).toBe(true);
    expect(meleeOnly(archer, styles)).toBe(false);
    expect(meleeOnly(wolf, styles)).toBe(false);
    const runner = { hitpoints: 10, magic: 59, prayer: 99 }, low = { hitpoints: 10, magic: 59, prayer: PROTECT_MELEE_LEVEL - 1 };
    expect(deadlyTo(dog, runner, styles)).toBe(false);
    expect(deadlyTo(dog, low, styles)).toBe(true);
    expect(deadlyTo(archer, runner, styles)).toBe(true);
    const saved = process.env.PRAYER_GUARD;
    process.env.PRAYER_GUARD = '0';
    try { expect(deadlyTo(dog, runner, styles)).toBe(true); } finally { if (saved === undefined) delete process.env.PRAYER_GUARD; else process.env.PRAYER_GUARD = saved; }
});

import { protectedFromMelee } from '../src/danger';
test('Protect from Melee counts only when it is on now and has points', () => {
    const on = (points: number, index = 14) => ({ prayers: { activePrayers: Array.from({ length: 15 }, (_, i) => i === index), prayerPoints: points } });
    expect(protectedFromMelee(on(30))).toBe(true);
    expect(protectedFromMelee(on(0))).toBe(false);          // no points left
    expect(protectedFromMelee(on(30, 13))).toBe(false);     // Protect from Missiles, not Melee
    expect(protectedFromMelee({ prayers: { activePrayers: Array(15).fill(false), prayerPoints: 30 } })).toBe(false); // switched off, as in a script that sends its own togglePrayer
    expect(protectedFromMelee({ prayers: { prayerPoints: 30 } })).toBe(false);
    expect(protectedFromMelee(null)).toBe(false);
});

test('a live melee-only hunter has no square only while the account is protected from melee', () => {
    const dog = parseHunter({ id: 99001, name: 'Guard dog', combat: 44, spawns: [{ x: 100, z: 100, level: 0 }] }, 'huntmode=cowardly')!;
    const archer = parseHunter({ id: 99002, name: 'Archer', combat: 44, spawns: [{ x: 100, z: 100, level: 0 }] }, 'huntmode=ranged')!;
    const styles = new Map<number, readonly string[]>([[99002, ['ranged']]]);
    const seen = [{ id: 99001, name: 'Guard dog', x: 100, z: 100 }, { id: 99002, name: 'Archer', x: 110, z: 100 }];
    const prayer99 = { skills: { hitpoints: 10, prayer: 99 } };
    // Prayer 99 alone changes nothing: both hunters keep their square (the prayer may be off, or out of points).
    expect(liveHunters(seen, prayer99, 2, [dog, archer], styles).map(h => h.name)).toEqual(['Guard dog', 'Archer']);
    expect(liveHunters(seen, prayer99, 2, [dog, archer], styles, false).map(h => h.name)).toEqual(['Guard dog', 'Archer']);
    // Protected now: the melee-only dog is dropped, the ranged archer stays.
    expect(liveHunters(seen, prayer99, 2, [dog, archer], styles, true).map(h => h.name)).toEqual(['Archer']);
});

import { activeDanger, dangerSet, guardRoute, npcReach, pack, unpack, withDanger, withOpened } from '../src/danger';
test('the danger scope names only the keep tiles inside the closed ground', () => {
    const closed = new Set<string>();
    const grid = { isFlagged: () => false, changeFloor: (x: number, z: number, level: number, add: boolean) => { const k = `${level},${x},${z}`; if (add) closed.add(k); else closed.delete(k); } };
    const tiles = [{ x: 10, z: 10, level: 0 }, { x: 11, z: 10, level: 0 }];
    // A trip whose start and end are outside the closed ground: the same scope as a trip with other ends.
    const far = withDanger(grid, tiles, [{ x: 50, z: 50, level: 0 }, { x: 90, z: 90, level: 0 }], () => ({ kept: [...activeDanger()!.kept], closed: [...closed].sort() }), 'k');
    const other = withDanger(grid, tiles, [{ x: 51, z: 50, level: 0 }, { x: 90, z: 91, level: 0 }], () => ({ kept: [...activeDanger()!.kept], closed: [...closed].sort() }), 'k');
    expect(far).toEqual({ kept: [], closed: ['0,10,10', '0,11,10'] });
    expect(other).toEqual(far);
    // An end inside the closed ground stays open, and the scope names it.
    const inside = withDanger(grid, tiles, [{ x: 50, z: 50, level: 0 }, { x: 11, z: 10, level: 0 }], () => ({ kept: [...activeDanger()!.kept], closed: [...closed].sort() }), 'k');
    expect(inside).toEqual({ kept: ['0,11,10'], closed: ['0,10,10'] });
    expect(closed.size).toBe(0);
    expect(activeDanger()).toBeNull();
});

test('dangerSet with wide-square flood mask matches npcReach across walls and deduplicates overlapping spawns', () => {
    // Wall along x=102 blocks monster at (100,100) from stepping east past x=101 (melee hit reaches x=102, not x=103+).
    const grid = {
        isFlagged: () => false,
        changeFloor: () => {},
        canTravel: (_l: number, x: number, _z: number, dx: number) => !(x <= 101 && x + dx >= 102) && !(x >= 102 && x + dx <= 101),
        CollisionType: { NORMAL: 0 },
    };
    const wide = { id: 99123, name: 'Wide beast', combat: 80, mode: 'aggressive_melee', reach: 12, hunt: 6, tooStrong: false, spawns: [{ x: 100, z: 100, level: 0 }, { x: 100, z: 101, level: 0 }] };
    const acct = { skills: { hitpoints: 10 }, varps: {}, items: [] };
    const set = dangerSet(acct, 0, { minX: 0, maxX: 300, minZ: 0, maxZ: 300 }, [wide], grid);
    const seen = new Set(set);
    // No duplicates
    expect(seen.size).toBe(set.length);
    // Walkable west side and adjacent wall tile are closed; far side behind the wall stays open.
    expect(seen.has(pack(0, 100, 100))).toBe(true);
    expect(seen.has(pack(0, 102, 100))).toBe(true);
    expect(seen.has(pack(0, 104, 100))).toBe(false);
    // Exact parity with npcReach per-tile check
    const reach = npcReach(grid, () => undefined);
    const threat = { id: 99123, name: 'Wide beast', x: 100, z: 100, level: 0, r: 13, vislevel: 80, tooStrong: false, distant: false, hitRange: 1, maxHit: 10, attackRoll: 100, attackRate: 4 };
    expect(reach(threat, 100, 100)).toBe(true);
    expect(reach(threat, 102, 100)).toBe(true);
    expect(reach(threat, 104, 100)).toBe(false);
    expect(unpack(set[0]!).level).toBe(0);
});

import { accountCombatLevel } from '../src/danger';
import { sessionWalker } from '../src/walk';

test('accountCombatLevel uses baseSkills/combatLevel rather than drained skills, and liveHunters respects Wilderness', () => {
    const drained = {
        skills: { attack: 1, strength: 1, defence: 1, hitpoints: 99, prayer: 0, ranged: 1, magic: 1 },
        baseSkills: { attack: 99, strength: 99, defence: 99, hitpoints: 99, prayer: 99, ranged: 99, magic: 99 },
        combatLevel: 126,
    };
    expect(accountCombatLevel(drained)).toBe(126);
    expect(accountCombatLevel({ skills: drained.skills, baseSkills: drained.baseSkills })).toBe(126);
    expect(accountCombatLevel({ skills: { hitpoints: 10 }, combatLevel: 2 })).toBe(3);

    // Scorpion (id=107, vislevel 14, tooStrong=true): ignored outside Wilderness at combat 126, hunts inside Wilderness.
    expect(liveHunters([{ id: 107, name: 'Scorpion', x: 3200, z: 3200 }], drained)).toEqual([]);
    expect(liveHunters([{ id: 107, name: 'Scorpion', x: 3100, z: 3600 }], drained)).toHaveLength(1);
});

test('dangerTiles uses base Prayer >= 43 with prayer points > 0 and drops protection at 0 points', () => {
    const dog = parseHunter({ id: 99001, name: 'Guard dog', combat: 44, spawns: [{ x: 100, z: 100, level: 0 }] }, 'huntmode=cowardly')!;
    const box = { minX: 90, maxX: 110, minZ: 90, maxZ: 110 };
    const active = { skills: { hitpoints: 10, prayer: 5 }, baseSkills: { hitpoints: 10, prayer: 70 }, varps: {}, items: [] };
    const empty = { skills: { hitpoints: 10, prayer: 0 }, baseSkills: { hitpoints: 10, prayer: 70 }, varps: {}, items: [] };
    expect(dangerTiles(active, 0, box, [dog])).toEqual([]);
    expect(dangerTiles(empty, 0, box, [dog]).length).toBeGreaterThan(0);
});

test('npcReachMask blocks solid cave rock (>= 2 LOC or unallocated) while preserving 1-tile fences, and keeps KBD out of Temple of Ikov Chests #5 and #3', async () => {
    // Mock grid: 1-tile fence at x=102 allows ranged hit across; 2-tile rock wall at x=104..105 blocks ranged hit.
    const rockGrid: any = {
        isFlagged: (x: number, _z: number, _l: number, mask: number) => (mask & 0x100) !== 0 && (x === 102 || x === 104 || x === 105),
        changeFloor: () => {},
        canTravel: (_l: number, x: number, _z: number, dx: number) => {
            const nx = x + dx;
            return !(nx === 102 || nx === 104 || nx === 105);
        },
        CollisionType: { NORMAL: 0 },
    };
    const r = npcReach(rockGrid, () => undefined);
    const ranged = { id: 99124, name: 'Ranged', x: 100, z: 100, level: 0, r: 8, vislevel: 50, tooStrong: false, distant: false, hitRange: 6, maxHit: 5, attackRoll: 100, attackRate: 4 };
    expect(r(ranged, 103, 100)).toBe(true); // behind 1-tile fence
    expect(r(ranged, 106, 100)).toBe(false); // behind 2-tile rock wall

    const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    const grid: any = await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    pf.initPathfinding();
    const kbd = loadHunters().find(h => h.id === 50)!;
    const closed = new Set(dangerSet({ skills: { hitpoints: 10 }, varps: {}, items: [] }, 0, { minX: 2700, maxX: 2750, minZ: 9800, maxZ: 9850 }, [kbd], grid));
    for (const tile of [
        { x: 2719, z: 9838 }, { x: 2718, z: 9838 }, { x: 2719, z: 9839 }, { x: 2719, z: 9837 },
        { x: 2738, z: 9835 }, { x: 2737, z: 9835 }, { x: 2739, z: 9835 },
    ]) {
        expect(closed.has(pack(0, tile.x, tile.z))).toBe(false);
    }
});

test('sessionWalker.hunters does not permanently cache drained or incomplete stats', async () => {
    let st: any = {
        tick: 1,
        player: { worldX: 3200, worldZ: 3200, level: 0, combatLevel: 3 },
        skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10 }],
        inventory: [], equipment: [], nearbyLocs: [],
        nearbyNpcs: [{ id: 107, name: 'Scorpion', x: 3205, z: 3200, tileX: 3205, tileZ: 3200 }],
    };
    const deps = await sessionWalker({
        sdk: { getState: () => st },
        onTick: () => () => {},
        direct: async () => ({}),
    }, { noFareFloat: true });
    expect(deps.hunters!()).toHaveLength(1);
    st = {
        ...st,
        tick: 2,
        player: { worldX: 3200, worldZ: 3200, level: 0, combatLevel: 124 },
        skills: [{ name: 'Hitpoints', level: 10, baseLevel: 99 }, { name: 'Attack', level: 1, baseLevel: 99 }],
    };
    expect(deps.hunters!()).toEqual([]);
});

test('npcReach enforces line-of-sight and solid rock barriers for distant threats and locks wander=0 spawns', () => {
    // 2-tile rock wall at x=104..105 blocks distant threat at (100,100), while 1-tile fence at x=102 preserves sight.
    const grid: any = {
        isFlagged: (x: number, _z: number, _l: number, mask: number) => (mask & 0x100) !== 0 && (x === 102 || x === 104 || x === 105),
        changeFloor: () => {},
        canTravel: (_l: number, x: number, _z: number, dx: number) => {
            const nx = x + dx;
            return !(nx === 102 || nx === 104 || nx === 105);
        },
        hasLineOfSight: (_l: number, _sx: number, _sz: number, dx: number) => dx < 107,
        CollisionType: { NORMAL: 0 },
    };
    const r = npcReach(grid, () => undefined);
    const distantThreat = { id: 99125, name: 'Thrower', x: 100, z: 100, level: 0, r: 9, wander: 0, hitRange: 8, vislevel: 67, tooStrong: false, distant: true, maxHit: 7, attackRoll: 100, attackRate: 7 };
    expect(r(distantThreat, 103, 100)).toBe(true);  // across 1-tile fence
    expect(r(distantThreat, 106, 100)).toBe(false); // behind 2-tile rock wall
    expect(r(distantThreat, 107, 100)).toBe(false); // blocked by hasLineOfSight

    // Stationary melee (wander=0) only threatens within melee range of its spawn, not across r=2.
    const stationaryMelee = { id: 99126, name: 'Guard', x: 100, z: 100, level: 0, r: 2, wander: 0, vislevel: 91, tooStrong: true, distant: false, maxHit: 23, attackRoll: 100, attackRate: 6 };
    expect(r(stationaryMelee, 101, 101)).toBe(true);
    expect(r(stationaryMelee, 102, 102)).toBe(false);
});

test('withDanger and withOpened never call changeFloor on unallocated zones', () => {
    const touched: string[] = [];
    const closed = new Set<string>();
    const allocatedZones = new Set<string>(['0,1,1']); // zone (8..15, 8..15) allocated; (16..23, 8..15) unallocated
    const grid = {
        isZoneAllocated: (x: number, z: number, level: number) => allocatedZones.has(`${level},${x >>> 3},${z >>> 3}`),
        isFlagged: (x: number, z: number, level: number) => closed.has(`${level},${x},${z}`),
        changeFloor: (x: number, z: number, level: number, add: boolean) => {
            touched.push(`${level},${x},${z}:${add ? 1 : 0}`);
            const k = `${level},${x},${z}`;
            if (add) closed.add(k); else closed.delete(k);
        },
    };
    const tiles = [
        { x: 10, z: 10, level: 0 }, // allocated
        { x: 11, z: 10, level: 0 }, // allocated + kept
        { x: 16, z: 10, level: 0 }, // unallocated
        { x: 17, z: 10, level: 0 }, // unallocated + kept
    ];
    const inside = withDanger(grid, tiles, [{ x: 11, z: 10, level: 0 }, { x: 17, z: 10, level: 0 }], () => {
        const outer = activeDanger()!;
        const inner = withOpened(grid, Int32Array.from([pack(0, 10, 10), pack(0, 16, 10)]), 't', () => ({
            innerClosed: [...closed],
            innerKept: [...activeDanger()!.kept].sort(),
        }));
        return { outerKept: [...outer.kept].sort(), outerClosed: Array.from(outer.closed), inner };
    }, 'k');
    expect(inside.outerKept).toEqual(['0,11,10']);
    expect(inside.outerClosed).toEqual([pack(0, 10, 10)]);
    expect(inside.inner.innerClosed).toEqual([]);
    expect(inside.inner.innerKept).toEqual(['0,10,10', '0,11,10']);
    expect(touched).toEqual(['0,10,10:1', '0,10,10:0', '0,10,10:1', '0,10,10:0']);
    expect(closed.size).toBe(0);
});

test('guardRoute never allocates unallocated map-edge zones such as m56_55 beside Fenkenstrain swamp', async () => {
    const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    const grid: any = await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    pf.initPathfinding();
    expect(grid.isZoneAllocated(3584, 3520, 0)).toBe(false);
    // Reproduces route-worker warmWorld() (combat 3, HP 10) and avoidHarm=true across Fenkenstrain swamp.
    guardRoute(grid, { skills: {}, varps: {}, items: [] } as any, [{ x: 3222, z: 3218, level: 0 }], () => 0);
    guardRoute(grid, { skills: {}, varps: {}, items: [], avoidHarm: true } as any, [{ x: 3548, z: 3534, level: 0 }, { x: 3607, z: 3491, level: 0 }], () => 0);
    expect(grid.isZoneAllocated(3584, 3520, 0)).toBe(false);
    const corners = pf.findLongPath(0, 3548, 3534, 3607, 3491, 500) as { x: number; z: number }[];
    expect(corners.length).toBeGreaterThan(0);
    expect(corners.some(c => c.x >= 3584 && c.z >= 3520)).toBe(false);
    expect(corners.some(c => c.x === 3580 && c.z === 3525)).toBe(false);
});

test('guardWalk keeps non-Wilderness Edgeville walks out of Level 1 Wilderness while preserving intentional Wilderness entry/exit', async () => {
    const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    const grid: any = await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    pf.initPathfinding();
    const acct = {
        skills: { attack: 80, defence: 70, strength: 80, hitpoints: 99, prayer: 43 },
        varps: {},
        items: [],
        combatLevel: 95,
    } as any;
    const walkTiles = (from: { x: number; z: number; level: number }, to: { x: number; z: number; level: number }) => {
        const corners = guardWalk(grid, acct, from, to, 32, () => pf.findLongPath(from.level, from.x, from.z, to.x, to.z, 500, [])) as { x: number; z: number }[];
        return cornerTiles(from, corners);
    };
    const safePairs = [
        [{ x: 3096, z: 3468, level: 0 }, { x: 2954, z: 3500, level: 0 }], // Edgeville Dungeon ladder -> Goblin Village
        [{ x: 3094, z: 3492, level: 0 }, { x: 2954, z: 3500, level: 0 }], // Edgeville Bank -> Goblin Village
        [{ x: 3096, z: 3467, level: 0 }, { x: 3051, z: 3496, level: 0 }], // Edgeville trapdoor -> Monastery altar
        [{ x: 3051, z: 3496, level: 0 }, { x: 3096, z: 3467, level: 0 }], // Monastery altar -> Edgeville trapdoor
        [{ x: 2931, z: 3536, level: 0 }, { x: 3096, z: 3467, level: 0 }], // Turael (west of Wildy) -> Edgeville
    ] as const;
    for (const [from, to] of safePairs) {
        const tiles = walkTiles(from, to);
        expect(tiles.length).toBeGreaterThan(0);
        const end = tiles[tiles.length - 1]!;
        expect(Math.max(Math.abs(end.x - to.x), Math.abs(end.z - to.z))).toBeLessThanOrEqual(1);
        expect(tiles.filter(t => inWilderness(t.x, t.z))).toEqual([]);
    }
    // Intentional entry into and exit out of Wilderness must remain unobstructed.
    const enter = walkTiles({ x: 3096, z: 3468, level: 0 }, { x: 3096, z: 3530, level: 0 });
    expect(enter.length).toBeGreaterThan(0);
    expect(enter.some(t => inWilderness(t.x, t.z))).toBe(true);
    const leave = walkTiles({ x: 3096, z: 3530, level: 0 }, { x: 3094, z: 3492, level: 0 });
    expect(leave.length).toBeGreaterThan(0);
    expect(leave[leave.length - 1]).toEqual({ x: 3094, z: 3492 });
    // Underground non-Wilderness walks (Edgeville Dungeon) stay south of z=9920 and do not allocate void zones.
    expect(grid.isZoneAllocated(3391, 10392, 0)).toBe(false);
    const dungeon = walkTiles({ x: 3112, z: 9837, level: 0 }, { x: 3145, z: 9914, level: 0 });
    expect(dungeon.length).toBeGreaterThan(0);
    expect(dungeon.filter(t => inWilderness(t.x, t.z))).toEqual([]);
    expect(grid.isZoneAllocated(3391, 10392, 0)).toBe(false);
});

import { closedOf } from '../src/danger';
import { withDoorPolicy } from '../src/door-policy';
import { resolveDirectCollisionGrid } from '../src/wasm-grid';

test('withDanger, withOpened, closedOf and withDoorPolicy direct-WASM paths match fallback bit-for-bit', async () => {
    const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    const grid: any = await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    pf.initPathfinding();
    const direct = resolveDirectCollisionGrid(grid);
    expect(direct).not.toBeNull();
    // Wrapper hiding WASM memory forces the non-direct fallback path on the same underlying grid.
    const fallbackGrid: any = {
        isFlagged: (x: number, z: number, l: number, mask: number) => grid.isFlagged(x, z, l, mask),
        changeFloor: (x: number, z: number, l: number, add: boolean) => grid.changeFloor(x, z, l, add),
        __set: (x: number, z: number, l: number, mask: number) => grid.__set(x, z, l, mask),
        changeWall: (x: number, z: number, l: number, a: number, s: number, br: boolean, r: boolean, add: boolean) => grid.changeWall(x, z, l, a, s, br, r, add),
        isZoneAllocated: (x: number, z: number, l: number) => grid.isZoneAllocated(x, z, l),
    };
    const FLOOR = 2097152;
    const sampleTiles = [
        { x: 3222, z: 3218, level: 0 }, // allocated walkable
        { x: 3223, z: 3218, level: 0 }, // allocated walkable (kept)
        { x: 3224, z: 3218, level: 0 }, // allocated walkable (opened in nested scope)
        { x: 3225, z: 3218, level: 0 }, // allocated walkable (extra keep for keepLen > 2)
        { x: 3226, z: 3218, level: 0 }, // allocated walkable (extra keep for keepLen > 2)
        { x: 3584, z: 3520, level: 0 }, // unallocated void zone
    ];
    const sortedPacked = Int32Array.from(sampleTiles.map(t => pack(t.level, t.x, t.z))).sort();
    const readMasks = (tiles: { x: number; z: number; level: number }[]) => tiles.map(t => {
        if (!grid.isZoneAllocated(t.x, t.z, t.level)) return -1;
        const m = direct!.mem();
        const zp = m[direct!.baseWord + ((t.level << 22) | ((t.z >>> 3) << 11) | (t.x >>> 3))]!;
        return zp ? m[(zp >>> 2) + ((t.x & 7) | ((t.z & 7) << 3))]! : -1;
    });
    const beforeMasks = readMasks(sampleTiles);

    const runDangerProbe = (g: any, keep: { x: number; z: number; level: number }[], tilesArg: Int32Array | typeof sampleTiles) =>
        withDanger(g, tilesArg, keep, () => {
            const outer = activeDanger()!;
            const outerSnap = {
                kept: [...outer.kept].sort(),
                closed: Array.from(outer.closed),
                closedLookup: Array.from(closedOf([sampleTiles[0]!, sampleTiles[1]!, sampleTiles[2]!, sampleTiles[5]!])),
                masks: readMasks(sampleTiles),
            };
            const innerSnap = withOpened(g, Int32Array.from([pack(0, 3224, 3218), pack(0, 3584, 3520)]), 'esc', () => ({
                kept: [...activeDanger()!.kept].sort(),
                floorOpen: !grid.isFlagged(3224, 3218, 0, FLOOR),
                masks: readMasks(sampleTiles),
            }));
            return { outerSnap, innerSnap, afterInnerMasks: readMasks(sampleTiles) };
        }, 'probe');

    // Test both keepLen <= 2 and keepLen > 2 on a sorted Int32Array and on a Tile list.
    for (const keep of [[sampleTiles[1]!], [sampleTiles[1]!, sampleTiles[3]!, sampleTiles[4]!]]) {
        for (const tilesArg of [sortedPacked, sampleTiles]) {
            const directRes = runDangerProbe(grid, keep, tilesArg);
            const fallbackRes = runDangerProbe(fallbackGrid, keep, tilesArg);
            expect(directRes).toEqual(fallbackRes);
            expect(readMasks(sampleTiles)).toEqual(beforeMasks);
            expect(grid.isZoneAllocated(3584, 3520, 0)).toBe(false);
        }
    }
    // guardRoute's cached route tiles take the compiled static path on the WASM grid; the wrapper takes the per-tile path.
    const weak = { skills: { hitpoints: 10 }, varps: {}, items: [] } as any;
    const routeKeep = [{ x: 3222, z: 3218, level: 0 }, { x: 3210, z: 3424, level: 0 }];
    const routeProbe = (g: any) => guardRoute(g, weak, routeKeep, () => {
        const s = activeDanger()!;
        const head = Array.from(s.closed.subarray(0, 256), unpack);
        return {
            key: s.key, kept: [...s.kept].sort(), n: s.closed.length,
            hash: Bun.hash(new Uint8Array(s.closed.buffer, s.closed.byteOffset, s.closed.byteLength)).toString(),
            head, headMasks: readMasks(head), lookup: Array.from(closedOf(head.slice(0, 8))),
        };
    });
    const routeFirst = routeProbe(grid), routeSecond = routeProbe(grid), routeFallback = routeProbe(fallbackGrid);
    expect(routeFirst.n).toBeGreaterThan(1000);
    expect(routeFirst).toEqual(routeFallback);
    expect(routeSecond).toEqual(routeFallback);
    expect(routeFirst.head.every(t => !grid.isFlagged(t.x, t.z, t.level, FLOOR))).toBe(true);
    expect(activeDanger()).toBeNull();
    // Unsorted scope fallback in closedOf + throw restoration in direct withDanger.
    const unsorted = Int32Array.from([pack(0, 3224, 3218), pack(0, 3222, 3218)]);
    expect(() => withDanger(grid, unsorted, [], () => {
        expect(Array.from(closedOf([sampleTiles[0]!, sampleTiles[2]!])).sort((a, b) => a - b)).toEqual([pack(0, 3222, 3218), pack(0, 3224, 3218)]);
        throw Error('boom');
    }, 'unsorted')).toThrow('boom');
    expect(readMasks(sampleTiles)).toEqual(beforeMasks);
    expect(activeDanger()).toBeNull();

    // withDoorPolicy direct-WASM vs fallback parity across shapes 0, 1, 2, 3, 9, directional masks, nesting, and throw restore.
    const watchBox: { x: number; z: number; level: number }[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) watchBox.push({ x: 3222 + dx, z: 3218 + dz, level: 0 });
    const boxBefore = readMasks(watchBox);
    const blocks = [
        { x: 3222, z: 3218, level: 0, angle: 0, shape: 0, blockrange: true },
        { x: 3222, z: 3218, level: 0, angle: 1, shape: 1, blockrange: false },
        { x: 3222, z: 3218, level: 0, angle: 2, shape: 2, blockrange: true },
        { x: 3222, z: 3218, level: 0, angle: 3, shape: 3, blockrange: false },
        { x: 3222, z: 3218, level: 0, angle: 0, shape: 9, blockrange: true },
        { x: 3222, z: 3218, level: 0, angle: 1, whenAxis: true },
        { x: 3222, z: 3218, level: 0, angle: 3, whenAxis: false },
        { x: 3584, z: 3520, level: 0, angle: 0, shape: 0, blockrange: false }, // unallocated -> skipped
    ];
    const insideDirect = withDoorPolicy(grid, blocks, () => withDoorPolicy(grid, blocks.slice(0, 2), () => readMasks(watchBox)));
    const insideFallback = withDoorPolicy(fallbackGrid, blocks, () => withDoorPolicy(fallbackGrid, blocks.slice(0, 2), () => readMasks(watchBox)));
    expect(insideDirect).toEqual(insideFallback);
    expect(readMasks(watchBox)).toEqual(boxBefore);
    expect(() => withDoorPolicy(grid, blocks, () => { throw Error('door-boom'); })).toThrow('door-boom');
    expect(readMasks(watchBox)).toEqual(boxBefore);
    expect(grid.isZoneAllocated(3584, 3520, 0)).toBe(false);
});

test('escapeTiles default spatial index matches linear scan across accounts and levels', () => {
    const allHunters = loadHunters();
    const copy = [...allHunters]; // distinct array reference forces linear fallback path
    const accts: { skills: Record<string, number>; varps: Record<string, number>; items: string[] }[] = [
        { skills: { hitpoints: 10, prayer: 1 }, varps: {}, items: [] },
        { skills: { hitpoints: 40, attack: 50, strength: 50, defence: 40, prayer: 43 }, varps: {}, items: [] },
        { skills: { hitpoints: 99, attack: 99, strength: 99, defence: 99, prayer: 99 }, varps: {}, items: [] },
    ];
    const probeTiles = [
        { x: 3222, z: 3218, level: 0 }, // Lumbridge safe
        { x: 2845, z: 3495, level: 0 }, // White Wolf Mountain
        { x: 3233, z: 3369, level: 0 }, // Dark wizards south of Varrock
        { x: 2716, z: 9817, level: 0 }, // KBD lair
        { x: 3110, z: 3160, level: 2 }, // Wizards' Tower floor 2
    ];
    const sortPacked = (ts: { x: number; z: number; level: number }[]) => ts.map(t => pack(t.level, t.x, t.z)).sort((a, b) => a - b);
    for (const a of accts) {
        for (const t of probeTiles) {
            expect(sortPacked(escapeTiles(a, t))).toEqual(sortPacked(escapeTiles(a, t, copy)));
        }
    }
});

test('dangerSet default spatial index and walkDangerAccount match linear scan bit-for-bit', async () => {
    const { walkDangerAccount } = await import('../src/danger');
    const allHunters = loadHunters();
    const copy = [...allHunters];
    const richAccts: any[] = [
        { skills: { hitpoints: 10, prayer: 1, thieving: 55 }, varps: { foo: 1 }, items: ['coins'], coins: 9999, visibleLocs: [{ id: 1, x: 1, z: 1, level: 0 }] },
        { skills: { hitpoints: 40, attack: 50, strength: 50, defence: 40, prayer: 43, cooking: 70 }, baseSkills: { hitpoints: 40, attack: 50, strength: 50, defence: 40, prayer: 43 }, varps: { bar: 2 }, items: ['shark'], coins: 500 },
        { combatLevel: 95, skills: { hitpoints: 99, attack: 80, strength: 80, defence: 70, prayer: 45, ranged: 70, magic: 60, mining: 85 }, varps: {}, items: ['rune_pickaxe'] },
    ];
    const boxes = [
        { level: 0, box: { minX: 3180, maxX: 3260, minZ: 3200, maxZ: 3420 } },
        { level: 0, box: { minX: 2800, maxX: 2900, minZ: 3460, maxZ: 3530 } },
        { level: 0, box: { minX: 2670, maxX: 2760, minZ: 9780, maxZ: 9860 } },
        { level: 2, box: { minX: 3080, maxX: 3140, minZ: 3130, maxZ: 3190 } },
    ];
    const sortSet = (arr: Int32Array) => Array.from(arr).sort((a, b) => a - b);
    for (const a of richAccts) {
        const projected = walkDangerAccount(a);
        expect(projected.items).toEqual([]);
        expect(projected.varps).toEqual({});
        expect((projected as any).visibleLocs).toBeUndefined();
        expect((projected as any).coins).toBeUndefined();
        for (const b of boxes) {
            const ref = sortSet(dangerSet(a, b.level, b.box, copy));
            expect(sortSet(dangerSet(a, b.level, b.box))).toEqual(ref);
            expect(sortSet(dangerSet(projected, b.level, b.box))).toEqual(ref);
        }
    }
});

test('escapeTiles, closedOf, and withOpened caches preserve exact results across scopes, mutations, and distinct open lists', async () => {
    const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    const grid: any = await import('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    pf.initPathfinding();
    const weak = { skills: { hitpoints: 18, prayer: 1 }, varps: {}, items: [] };
    const wolfTile = { x: 2847, z: 3498, level: 0 };
    const safeTile = { x: 3222, z: 3218, level: 0 };

    // Repeated default-list escapeTiles returns the same frozen cached reference.
    const e1 = escapeTiles(weak, wolfTile);
    const e2 = escapeTiles(weak, wolfTile);
    expect(e1.length).toBeGreaterThan(0);
    expect(e2).toBe(e1);
    expect(Object.isFrozen(e1)).toBe(true);
    expect(escapeTiles(weak, safeTile)).toEqual([]);

    // Un-owned mutable Tile[] arrays are never falsely memoized in closedOf across in-place mutations.
    const mockClosed = new Set<string>();
    const mockGrid = {
        isFlagged: () => false,
        changeFloor: (x: number, z: number, level: number, add: boolean) => {
            const k = `${level},${x},${z}`;
            if (add) mockClosed.add(k); else mockClosed.delete(k);
        },
    };
    const tA = { x: 2847, z: 3498, level: 0 }, tB = { x: 2848, z: 3498, level: 0 };
    withDanger(mockGrid, [tA, tB], [], () => {
        const mutable = [tA];
        expect(Array.from(closedOf(mutable))).toEqual([pack(0, 2847, 3498)]);
        mutable.push(tB);
        expect(Array.from(closedOf(mutable)).sort((a, b) => a - b)).toEqual([pack(0, 2847, 3498), pack(0, 2848, 3498)]);
        // Static escapeTiles list memoizes within the scope and reflects the active scope only.
        const c1 = closedOf(e1);
        const c2 = closedOf(e1);
        expect(c2).toBe(c1);
        expect(Array.from(c1).sort((a, b) => a - b)).toEqual([pack(0, 2847, 3498), pack(0, 2848, 3498)]);
    }, 'scope-a');

    // Distinct scope with tA kept open must compute a fresh closedOf without reusing scope-a.
    withDanger(mockGrid, [tA, tB], [tA], () => {
        expect(Array.from(closedOf(e1))).toEqual([pack(0, 2848, 3498)]);
    }, 'scope-b');

    // Direct-WASM withOpened caches words for identical (outer, tag, open) and still handles distinct open lists on the same tag.
    if (grid) {
        const FLOOR = 2097152;
        guardRoute(grid, weak, [{ x: 2946, z: 3368, level: 0 }, { x: 2612, z: 3092, level: 0 }], () => {
            const open1 = closedOf(e1);
            expect(open1.length).toBeGreaterThan(10);
            expect(closedOf(e1)).toBe(open1);
            const sample = unpack(open1[0]!);
            const other = unpack(open1[open1.length - 1]!);
            const openSubset = new Int32Array([open1[0]!]);
            expect(grid.isFlagged(sample.x, sample.z, sample.level, FLOOR)).toBe(true);
            withOpened(grid, open1, 'wolf-tag', () => {
                expect(grid.isFlagged(sample.x, sample.z, sample.level, FLOOR)).toBe(false);
                expect(grid.isFlagged(other.x, other.z, other.level, FLOOR)).toBe(false);
            });
            // Repeat call hits cached words and leaves tiles restored.
            withOpened(grid, open1, 'wolf-tag', () => {
                expect(grid.isFlagged(sample.x, sample.z, sample.level, FLOOR)).toBe(false);
            });
            expect(grid.isFlagged(sample.x, sample.z, sample.level, FLOOR)).toBe(true);
            // Distinct open Int32Array under same tag must only open openSubset, not other.
            withOpened(grid, openSubset, 'wolf-tag', () => {
                expect(grid.isFlagged(sample.x, sample.z, sample.level, FLOOR)).toBe(false);
                expect(grid.isFlagged(other.x, other.z, other.level, FLOOR)).toBe(true);
            });
            expect(grid.isFlagged(sample.x, sample.z, sample.level, FLOOR)).toBe(true);
        });
    }
});
