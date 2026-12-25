import { expect, test } from 'bun:test';
import { loadTravel } from '../../core/src/travel';
import type { Account, Tile } from '../../core/src/world-types';
import { hopRouteLength, hopsTo } from '../src/quest/sweep-plan';
import { castsLeaveHold, groundTiles, sweepPlanShortcut } from '../src/quest/sweep-travel';

const T = (x: number, z: number): Tile => ({ x, z, level: 0 });
const cast = (name: string) => {
    const travel = loadTravel().find(t => t.id.startsWith(`spell:${name}_teleport:`))!;
    return { kind: 'travel' as const, travel, at: travel.from, to: travel.to };
};
type Point = { x: number; z: number };

test('a planned spell is taken when it saves more than a Law rune is worth over the ground path', async () => {
    const pf = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    pf.initPathfinding();
    const walker = { plan: (level: number, a: Point, b: Point) => pf.findLongPath(level, a.x, a.z, b.x, b.z, 500) };
    // [plan, from, to, plan cost, straight line, ground path, taken]: QUEST_SWEEP_SPELL lines of live quest rows.
    for (const [spell, from, to, cost, straight, ground, taken] of [
        ['falador', T(3185, 3383), T(3014, 3225), 192, 171, 379, true],   // Heroes' Quest, Varrock to Port Sarim
        ['falador', T(2807, 3441), T(2899, 3427), 124, 92, 243, true],    // Digsite, Catherby to Taverley
        ['camelot', T(2727, 3493), T(2763, 3513), 40, 36, 72, true],      // Holy Grail, Seers' Village to Camelot
        ['varrock', T(3253, 3403), T(3191, 3364), 72, 62, 79, false],     // Heroes' Quest, across Varrock
        ['falador', T(2945, 3368), T(2884, 3398), 144, 61, 155, false],   // Heroes' Quest, Falador to Taverley
        ['camelot', T(2807, 3451), T(2762, 3440), 47, 45, 49, false],     // Merlin's Crystal, Catherby to the Beehive
    ] as const) {
        const plan = { cost, legs: [cast(spell)] }, hops = hopsTo(from, to);
        expect(hops).toEqual([]);
        expect(hopRouteLength(from, to, hops)).toBe(straight);
        expect(await groundTiles(walker, from, to)).toBe(ground);
        expect([spell, cost, sweepPlanShortcut(plan, from, to, hops, ground)]).toEqual([spell, cost, taken]);
        // With no ground path known the walk keeps its runes.
        expect(sweepPlanShortcut(plan, from, to, hops, null)).toBe(false);
    }
    // A plan that comes when 200 of the 379 tiles are walked saves nothing any more.
    expect(sweepPlanShortcut({ cost: 192, legs: [cast('falador')] }, T(3185, 3383), T(3014, 3225), [], 379, T(3085, 3383))).toBe(true);
    expect(sweepPlanShortcut({ cost: 192, legs: [cast('falador')] }, T(3185, 3383), T(3014, 3225), [], 379, T(2985, 3383))).toBe(false);
});

test('a ground path that ends short of the goal has no length', async () => {
    const ends = (x: number, z: number) => ({ plan: () => [{ x: 3100, z: 3200 }, { x, z }] });
    expect(await groundTiles(ends(3100, 3300), T(3000, 3200), T(3100, 3300))).toBe(200);
    expect(await groundTiles(ends(3100, 3290), T(3000, 3200), T(3100, 3300))).toBeNull();
    expect(await groundTiles({ plan: () => [] }, T(3000, 3200), T(3100, 3300))).toBeNull();
});

test('a spell that the ground path pays for leaves the laws that a later row holds', () => {
    const plan = { legs: [cast('falador')] };
    const pack = (laws: number): Account => ({ skills: { magic: 87 }, varps: {}, items: ['lawrune', 'airrune', 'waterrune'], counts: { lawrune: laws, airrune: 9, waterrune: 1 } });
    const env = { WALK_RESERVE_COUNTS: 'lawrune:22' }, bank = (laws: number) => [{ id: 563, count: laws }];
    expect(castsLeaveHold(plan, pack(1), [], {})).toBe(true);
    // The bank holds the 22 laws: the pack's law is free. A bank one law short takes it.
    expect(castsLeaveHold(plan, pack(1), bank(22), env)).toBe(true);
    expect(castsLeaveHold(plan, pack(1), bank(21), env)).toBe(false);
    expect(castsLeaveHold(plan, pack(2), bank(21), env)).toBe(true);
    // Two casts need two free laws. With no bank seen the pack owes the whole hold.
    expect(castsLeaveHold({ legs: [cast('falador'), cast('falador')] }, { ...pack(2), counts: { lawrune: 2, airrune: 9, waterrune: 2 } }, bank(21), env)).toBe(false);
    expect(castsLeaveHold(plan, pack(3), [], env)).toBe(false);
});
