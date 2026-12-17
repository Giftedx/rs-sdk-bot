import { beforeAll, expect, test } from 'bun:test';
import * as pf from '../../../vendor/rs-sdk/sdk/pathfinding';
import { blockUncrossedStartDoors, START_DOOR_BLOCK_MS, uncrossedStartDoors } from '../src/walk/start-doors';

// The Yanille druid room door loc_2559 at 2601,9482 (a wall on the south edge of its tile, locked from outside). Inside
// the room, at 2601,9482, the walk to 2613,9485 goes north and does not go through it; from outside, at 2601,9481, it does.
const INSIDE = { x: 2601, z: 9482, level: 0 }, OUTSIDE = { x: 2601, z: 9481, level: 0 }, ROOM = { x: 2613, z: 9485, level: 0 };
beforeAll(() => pf.initPathfinding());

test('a door beside the start that the path does not go through is found, and a door it goes through is not', () => {
    const inside = uncrossedStartDoors(pf, INSIDE, ROOM);
    expect(inside.map(d => [d.x, d.z])).toEqual([[2601, 9482]]);
    // The SDK walker would open it: findDoorsAlongPath lists it beside the first waypoint.
    expect(pf.findDoorsAlongPath(pf.findLongPath(0, INSIDE.x, INSIDE.z, ROOM.x, ROOM.z, 500)).map(d => [d.x, d.z])).toContainEqual([2601, 9482]);
    expect(uncrossedStartDoors(pf, OUTSIDE, ROOM)).toEqual([]);
    // A start one tile from the door, inside the room.
    expect(uncrossedStartDoors(pf, { x: 2601, z: 9483, level: 0 }, ROOM).map(d => [d.x, d.z])).toEqual([[2601, 9482]]);
    // No door within a tile of the start: no path search.
    let searches = 0;
    const counted = { getDoorAt: () => undefined, findLongPath: () => { searches++; return []; } };
    expect(uncrossedStartDoors(counted, { x: 3222, z: 3218, level: 0 }, ROOM)).toEqual([]);
    expect(searches).toBe(0);
});

test('the walk blocks the uncrossed start doors in the SDK session before walkTo', () => {
    const blocks: [number, number, number, number | undefined][] = [];
    const sdkAt = (t: { x: number; z: number; level: number }) => ({
        getState: () => ({ player: { worldX: t.x, worldZ: t.z, level: t.level } }),
        blockDoorTemporarily: (level: number, x: number, z: number, ttlMs?: number) => { blocks.push([level, x, z, ttlMs]); return true; },
    });
    expect(blockUncrossedStartDoors(sdkAt(INSIDE), ROOM, pf).length).toBe(1);
    expect(blocks).toEqual([[0, 2601, 9482, START_DOOR_BLOCK_MS]]);
    blocks.length = 0;
    expect(blockUncrossedStartDoors(sdkAt(OUTSIDE), ROOM, pf)).toEqual([]);
    expect(blockUncrossedStartDoors(sdkAt(INSIDE), { ...ROOM, level: 1 }, pf)).toEqual([]);
    expect(blockUncrossedStartDoors({ getState: () => ({ player: { worldX: INSIDE.x, worldZ: INSIDE.z, level: 0 } }) }, ROOM, pf)).toEqual([]);
    expect(blocks).toEqual([]);
});
