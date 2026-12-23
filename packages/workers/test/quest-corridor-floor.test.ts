import { expect, test } from 'bun:test';
import type { PathPoint } from '../../core/src/walk';
import { atCorridorPoint, corridorRouteTarget, corridorRouteTargets, nearCorridorGround, routesMidRun, walkQuestCorridorRecovering } from '../src/quest/helpers';

// Route chain 50051113099 seed 8: Rune Mysteries walked to the Duke's door from the Troll Stronghold upstairs. The routed
// walk went to the ground floor's 3207,3221 and the x,z arrival passed, so "duke: no npc" at 3207,3221,0.
const DUKE_DOOR = { x: 3207, z: 3221, tol: 1, level: 1 };

test('a corridor point on a floor is reached only on that floor', () => {
    expect(atCorridorPoint({ x: 3207, z: 3221, level: 0 }, DUKE_DOOR, 1)).toBe(false);
    expect(atCorridorPoint({ x: 3207, z: 3221, level: 1 }, DUKE_DOOR, 1)).toBe(true);
    expect(atCorridorPoint({ x: 3209, z: 3221, level: 1 }, DUKE_DOOR, 1)).toBe(false);
    // A point with no floor keeps the x,z check.
    expect(atCorridorPoint({ x: 3207, z: 3221, level: 2 }, { x: 3207, z: 3221 }, 1)).toBe(true);
    expect(atCorridorPoint(null, { x: 3207, z: 3221 }, 1)).toBe(false);
});

test('a routed walk goes to the corridor point floor, else the ground floor', () => {
    expect(corridorRouteTarget(DUKE_DOOR)).toEqual({ x: 3207, z: 3221, level: 1 });
    expect(corridorRouteTarget({ x: 3207, z: 3221 })).toEqual({ x: 3207, z: 3221, level: 0 });
});

test('a routed walk that lands on the wrong floor does not end the corridor walk as arrived', async () => {
    let at = { x: 2840, z: 10049, level: 1 };
    const routes: unknown[] = [];
    const io = {
        tick: () => 0,
        stop: () => false,
        near: (p: PathPoint, tol: number) => atCorridorPoint(at, p, tol),
        // walkPath keeps to one floor: from the ground floor it reaches 3207,3221 on that floor.
        walk: async (points: PathPoint[]) => {
            if (at.z < 6400) at = { ...at, x: points.at(-1)!.x, z: points.at(-1)!.z };
            return { ok: at.z < 6400, next: at.z < 6400 ? points.length : 0, ticks: 1, still: 0, clicks: 1, repaths: 0, doors: 0 };
        },
        route: async (to: PathPoint) => {
            routes.push(corridorRouteTarget(to));
            at = { x: 3207, z: 3221, level: 0 };
            return atCorridorPoint(at, { ...to, level: corridorRouteTarget(to).level }, 4);
        },
    };
    const r = await walkQuestCorridorRecovering(io, [DUKE_DOOR], 100);
    expect(routes).toEqual([{ x: 3207, z: 3221, level: 1 }]);
    expect(r.ok).toBe(false);
});

test('a far routed walk to a point upstairs goes to the ground tile first', () => {
    // Route chain 50059665101 seed 7: 2840,10049,1 to 3207,3221,1 ran past the 15 s search budget.
    expect(corridorRouteTargets(DUKE_DOOR, { x: 2840, z: 10049, level: 1 })).toEqual([
        { x: 3207, z: 3221, level: 0 }, { x: 3207, z: 3221, level: 1 },
    ]);
    expect(corridorRouteTargets(DUKE_DOOR, null)).toEqual([{ x: 3207, z: 3221, level: 0 }, { x: 3207, z: 3221, level: 1 }]);
    // Near the point, the walk goes straight to its floor.
    expect(corridorRouteTargets(DUKE_DOOR, { x: 3206, z: 3209, level: 0 })).toEqual([{ x: 3207, z: 3221, level: 1 }]);
    // A ground-floor point, or one with no floor, needs one walk.
    expect(corridorRouteTargets({ x: 3207, z: 3221 }, { x: 2840, z: 10049, level: 1 })).toEqual([{ x: 3207, z: 3221, level: 0 }]);
});

test('the ground walk hands over near the point on the surface', () => {
    const ground = { x: 3207, z: 3221, level: 0 };
    // Bench run 50066362266 seed 9: the castle stairs (3205,3209) and the Lumbridge teleport landing (3221,3218).
    expect(nearCorridorGround({ x: 3205, z: 3209, level: 0 }, ground)).toBe(true);
    expect(nearCorridorGround({ x: 3221, z: 3218, level: 0 }, ground)).toBe(true);
    expect(nearCorridorGround({ x: 3207, z: 3246, level: 0 }, ground)).toBe(false);
    // Upstairs, or underground below the castle, is not the surface tile.
    expect(nearCorridorGround({ x: 3207, z: 3221, level: 1 }, ground)).toBe(false);
    expect(nearCorridorGround({ x: 3207, z: 9621, level: 0 }, ground)).toBe(false);
    expect(nearCorridorGround(null, ground)).toBe(false);
});

test('a stuck walk to one ground tile may ask the router in the middle of a run, a corridor with bends may not', () => {
    const palace = { x: 3223, z: 3470, level: 0 }, baraek = { x: 3218, z: 3434, tol: 3 };
    expect(routesMidRun([baraek], palace)).toBe(true);
    expect(routesMidRun([{ x: 3218, z: 3464 }, baraek], palace)).toBe(false);
    // Upstairs, underground and the Wilderness keep the walk of the quest.
    expect(routesMidRun([baraek], { ...palace, level: 1 })).toBe(false);
    expect(routesMidRun([{ ...baraek, level: 1 }], palace)).toBe(false);
    expect(routesMidRun([baraek], { x: 3244, z: 9782, level: 0 })).toBe(false);
    expect(routesMidRun([{ x: 3218, z: 3600 }], palace)).toBe(false);
    expect(routesMidRun([baraek], null)).toBe(false);
});
