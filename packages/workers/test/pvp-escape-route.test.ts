// The run out of the Wilderness on foot, on the collision map of the server.
import { beforeAll, expect, test } from 'bun:test';
import { escapeDoor, escapeTile, type EscapeRoute } from '../src/pvp/fight';
import { armyEscapeReach } from '../src/pvp/pk-army';
import { wildDragonEscapeReach } from '../src/combat/survivability';
import { loadPathfinding } from '../../core/src/pathcache';
import { expandPath, wildEscapeGoal } from '../../core/src/walk';

type Tile = { x: number; z: number };
let paths: typeof import('../../../vendor/rs-sdk/sdk/pathfinding');
beforeAll(async () => {
    await loadPathfinding();
    paths = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    paths.initPathfinding();
});
const path = (from: Tile, to: Tile): Tile[] => expandPath(from, paths.findLongPath(0, from.x, from.z, to.x, to.z));
// Each walk goes 24 tiles along its path, then the worker aims again.
const walkOut = (from: Tile, limit: number, aim: (at: Tile) => Tile, walks = 60) => {
    let at = from, tiles = 0;
    for (let i = 0; i < walks && at.z > limit; i++) {
        const leg = path(at, aim(at)).slice(0, 24);
        if (!leg.length) break;
        tiles += leg.length; at = leg.at(-1)!;
    }
    return { out: at.z <= limit, tiles };
};

// The rune rocks, the chaos temple, the green dragons (level 37 and level 19), the bone yard, the demonic ruins and the scorpion pit.
const STANDS: Record<string, Tile> = { rocks: { x: 3058, z: 3883 }, temple: { x: 2950, z: 3821 }, dragons: { x: 3092, z: 3810 }, east: { x: 3340, z: 3670 },
    yard: { x: 3240, z: 3751 }, ruins: { x: 3288, z: 3886 }, pit: { x: 3233, z: 3945 } };
test('the fixed goal leads out of the Wilderness from each place where accounts stand', () => {
    for (const [name, from] of Object.entries(STANDS)) {
        const goal = wildEscapeGoal(from, 0), whole = path(from, goal).length;
        const run = walkOut(from, 3519, () => goal);
        expect([name, run.out]).toEqual([name, true]);
        expect(run.tiles).toBeLessThanOrEqual(whole + 30);
    }
});

test('a goal 20 tiles south of each new tile does not leave the scorpion pit', () => {
    expect(walkOut(STANDS.pit!, 3519, at => ({ x: at.x, z: at.z - 20 })).out).toBe(false);
});

test('the clicks of the fight loop from the rune rocks reach the depth where a glory works', () => {
    const route: EscapeRoute = {}, goal = wildEscapeGoal(STANDS.rocks!, 30);
    let at = STANDS.rocks!;
    for (let now = 0; now < 60 && at.z > 3759; now++) {
        const to = escapeTile(at, goal.z, route, now, () => { route.goalZ = goal.z; route.plannedAt = now; route.tiles = [at, ...path(at, goal)]; });
        if (to) at = path(at, to).at(-1) ?? at;
    }
    expect(at.z).toBeLessThanOrEqual(3759);
});

test('escapeTile: one click goes at most 20 tiles, one path serves the whole run, and a path that failed is asked again after 10 ticks', () => {
    let calls = 0;
    const plan = () => { calls++; }, tiles = Array.from({ length: 41 }, (_, i) => ({ x: 100, z: 200 - i })), route: EscapeRoute = { goalZ: 160, tiles, plannedAt: 0 };
    expect(escapeTile({ x: 100, z: 200 }, 160, route, 1, plan)).toEqual({ x: 100, z: 180 });
    expect(escapeTile({ x: 102, z: 170 }, 160, route, 2, plan)).toEqual({ x: 100, z: 160 });
    expect(escapeTile({ x: 100, z: 160 }, 160, route, 3, plan)).toBeNull();
    expect(calls).toBe(0);
    expect(escapeTile({ x: 110, z: 170 }, 160, route, 4, plan)).toBeNull();
    expect(calls).toBe(1);
    const none: EscapeRoute = { goalZ: 160, tiles: [], plannedAt: 5 };
    escapeTile({ x: 110, z: 170 }, 160, none, 14, plan);
    expect(calls).toBe(1);
    escapeTile({ x: 110, z: 170 }, 160, none, 15, plan);
    expect(calls).toBe(2);
});

test('escapeDoor: the run opens the closed temple door on its path, and leaves an open door and a door beside the path', () => {
    const at = STANDS.temple!, route: EscapeRoute = { goalZ: 3757, tiles: [at, ...path(at, wildEscapeGoal(at, 30))] };
    const loc = (x: number, z: number, text: string) => ({ id: 1, x, z, optionsWithIndex: [{ text, opIndex: 1 }] }), tries = new Map<string, number>();
    const door = route.tiles!.find(t => t.x === 2958)!;
    expect(escapeDoor(at, route, [loc(2958, 3830, 'Open'), loc(door.x, door.z, 'Open')], tries)).toEqual({ x: door.x, z: door.z, id: 1, op: 1 });
    expect(escapeDoor(at, route, [loc(door.x, door.z, 'Close')], tries)).toBeNull();
    // Beside the closed door, on the inside.
    expect(escapeDoor({ x: 2957, z: 3820 }, route, [loc(door.x, door.z, 'Open')], new Map())).toMatchObject({ x: door.x, z: door.z });
    for (let i = 0; i < 7; i++) escapeDoor(at, route, [loc(door.x, door.z, 'Open')], tries);
    expect(escapeDoor(at, route, [loc(door.x, door.z, 'Open')], tries)).toBeNull();
});

test('the run goes to the level where the teleport of the account works', () => {
    const glory = { id: 1712, name: 'Amulet of glory(4)', slot: 0, count: 1 } as any;
    expect(armyEscapeReach(99, [glory], [], 0)).toBe(30);
    expect(armyEscapeReach(1, [], [], 0)).toBe(0);
    const state = (inventory: unknown[]) => ({ player: { worldX: 3092, worldZ: 3810 }, skills: [{ name: 'Magic', level: 1 }], inventory, equipment: [] }) as any;
    expect(wildDragonEscapeReach(state([glory]))).toBe(30);
    expect(wildDragonEscapeReach(state([]))).toBe(0);
});
