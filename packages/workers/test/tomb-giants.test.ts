import { expect, test } from 'bun:test';
import { seededRandom } from '../src/pvp/fight';
import {
    giantRisk, loadTombTerrain, planTombTick, TOMB_CHEST_STAND, TOMB_COFFIN_STAND, TOMB_GIANT, TOMB_LADDER_STAND,
    TombMap, tombRisk, TombWatch, type TombView,
} from '../src/quest/tomb-giants';

const map = new TombMap(loadTombTerrain());
const giant = (x: number, z: number, targetsMe = false) => ({ index: 1, id: TOMB_GIANT, x, z, targetsMe });
const view = (over: Partial<TombView>): TombView => ({ me: TOMB_LADDER_STAND, npcs: [], sinceHit: 99, ...over });
const plan = (v: TombView, to = TOMB_CHEST_STAND, stay = 5) => planTombTick(map, v, to, stay, 0.06, seededRandom(7));

test('the map joins the ladder, the chest and the coffin', () => {
    expect(map.path(TOMB_LADDER_STAND, TOMB_CHEST_STAND).at(-1)).toEqual(TOMB_CHEST_STAND);
    expect(map.path(TOMB_CHEST_STAND, TOMB_COFFIN_STAND).at(-1)).toEqual(TOMB_COFFIN_STAND);
    expect(map.watched(TOMB_CHEST_STAND)).toBe(true);
    expect(map.watched(TOMB_COFFIN_STAND)).toBe(false);
});

test('a giant in the corridor stops the walk before its range', () => {
    const me = { x: 2548, z: 9844 };
    expect(plan(view({ me, npcs: [giant(2543, 9844)] })).why).not.toBe('pass');
    // The same giant far away leaves the way free.
    expect(plan(view({ me, npcs: [giant(2528, 9843)] })).why).toBe('pass');
});

test('the blocked hit of another monster opens the way for a few ticks', () => {
    const me = { x: 2550, z: 9844 }, npcs = [giant(2543, 9844)];
    const path = map.path(me, { x: 2536, z: 9845 });
    expect(giantRisk(map, view({ me, npcs, sinceHit: 0 }), path.slice(0, 12), 0, 2, 60, seededRandom(7))).toBe(0);
    expect(giantRisk(map, view({ me, npcs, sinceHit: 8 }), path.slice(0, 12), 0, 2, 60, seededRandom(7))).toBeGreaterThan(0.5);
});

test('it fetches a zombie on the safe side, not one beside a giant', () => {
    const me = { x: 2548, z: 9844 };
    const zombie = (x: number, z: number) => ({ index: 2, id: 73, x, z, targetsMe: false });
    const near = plan(view({ me, npcs: [giant(2543, 9844), zombie(2551, 9844)] }));
    expect(near.why).toBe('fetch');
    expect(near.path.at(-1)).toEqual({ x: 2550, z: 9844 });
    expect(plan(view({ me, npcs: [giant(2543, 9844), zombie(2542, 9844)] })).path).toEqual([]);
});

test('the chest counts as reached only while the giants leave time to search it', () => {
    expect(plan(view({ me: TOMB_CHEST_STAND, npcs: [giant(2526, 9843)], sinceHit: 0 })).why).toBe('arrived');
    expect(plan(view({ me: TOMB_CHEST_STAND, npcs: [giant(2531, 9845)] })).why).not.toBe('arrived');
    // The chest itself keeps a giant on its west side away.
    expect(plan(view({ me: TOMB_CHEST_STAND, npcs: [giant(2528, 9843, true)] })).why).toBe('arrived');
});

test('the accepted risk rises before the runes outside expire at 300 ticks', () => {
    expect(tombRisk(0)).toBeLessThan(0.1);
    expect(tombRisk(220)).toBe(1);
});

test('the watch tells the attack of a giant from the hit of another monster', () => {
    const watch = new TombWatch();
    const npc = { index: 1, id: TOMB_GIANT, x: 2543, z: 9846, tileX: 2542, tileZ: 9845, targetIndex: 32768 + 4 };
    const at = (tick: number, spotanimId: number, hit?: number) => ({
        tick, player: { worldX: 2550, worldZ: 9844, spotanimId }, nearbyNpcs: [npc],
        combatEvents: hit === undefined ? [] : [{ tick: hit, type: 'damage_taken', sourceType: 'npc' }],
    });
    expect(watch.see(at(10, -1, 10))!.sinceHit).toBe(1);
    const later = watch.see(at(14, 339, 14))!;
    expect(later.sinceHit).toBe(5);
    expect(later.npcs[0]).toMatchObject({ x: 2542, z: 9845, targetsMe: true });
    expect(later.before!.get(1)).toEqual({ x: 2542, z: 9845 });
});
