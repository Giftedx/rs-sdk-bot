// The run out of deep Wilderness on foot, on the collision map of the server.
import { beforeAll, expect, test } from 'bun:test';
import { escapeStep, type EscapeRoute } from '../src/pvp/fight';
import { loadPathfinding } from '../../core/src/pathcache';

type Tile = { x: number; z: number };
let paths: typeof import('../../../vendor/rs-sdk/sdk/pathfinding');
beforeAll(async () => {
    await loadPathfinding();
    paths = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    paths.initPathfinding();
});

// Each step is a click: the account walks the path to the clicked tile, or to the nearest tile that it can reach.
const run = (from: Tile, step: (at: Tile) => Tile, clicks = 60): Tile => {
    let at = from;
    for (let i = 0; i < clicks && at.z > 3759; i++) at = paths.findLongPath(0, at.x, at.z, step(at).x, step(at).z).at(-1) ?? at;
    return at;
};

test('from the rune rocks in the Lava Maze a straight run south stays inside, and the routed run reaches glory depth', () => {
    const rocks = { x: 3058, z: 3883 };
    expect(run(rocks, at => ({ x: at.x, z: at.z - 14 })).z).toBeGreaterThan(3850);
    const route: EscapeRoute = {};
    expect(run(rocks, at => escapeStep(at, 3759, route, (a, b) => paths.findLongPath(0, a.x, a.z, b.x, b.z)) ?? at).z).toBeLessThanOrEqual(3759);
});

test('escapeStep: one click goes at most 20 tiles, one path serves the whole run, and no path is no step', () => {
    let calls = 0;
    const route: EscapeRoute = {}, find = (a: Tile, b: Tile) => { calls++; return [{ x: a.x - 30, z: a.z }, b]; };
    expect(escapeStep({ x: 100, z: 200 }, 120, route, find)).toEqual({ x: 80, z: 200 });
    expect(escapeStep({ x: 80, z: 200 }, 120, route, find)).toEqual({ x: 80, z: 190 });
    expect(calls).toBe(1);
    // Off the path by more than 3 tiles: a new path.
    escapeStep({ x: 60, z: 240 }, 120, route, find);
    expect(calls).toBe(2);
    expect(escapeStep({ x: 100, z: 200 }, 120, {}, () => [])).toBeNull();
});
