import { beforeAll, expect, test } from 'bun:test';
import * as pf from '../../../vendor/rs-sdk/sdk/pathfinding';
import type { DoorInfo } from '../../../vendor/rs-sdk/sdk/pathfinding';
import { blockUncrossedStartDoors, releaseStartDoors, START_DOOR_BLOCK_MS, uncrossedStartDoors, type StartDoorPathQuery } from '../src/walk-start-doors';
import { walkLeg } from '../src/walk-leg';
import { blockedDoorsNear } from '../src/world';
import type { Account, Tile } from '../src/world-types';

// The Yanille druid room door loc_2559 at 2601,9482 (a wall on the south edge of its tile, locked from outside). Inside
// the room, at 2601,9482, the walk to 2613,9485 goes north and does not go through it; from outside, at 2601,9481, it does.
const INSIDE = { x: 2601, z: 9482, level: 0 }, OUTSIDE = { x: 2601, z: 9481, level: 0 }, ROOM = { x: 2613, z: 9485, level: 0 };
// Live HaggisIron after the Clock Tower quest: 2566,3245 on the tower's ground floor, the walk to the Hazeel Cult start.
// The only way out for the account is the door loc_1530 at 2567,3245; the closet door at 2566,3237 is a key door.
const TOWER = { x: 2566, z: 3245, level: 0 }, TOWER_FIRST = { x: 2566, z: 3244, level: 0 }, HAZEEL = { x: 2566, z: 3271, level: 0 };
const ACCOUNT: Account = { skills: {}, varps: {}, items: [] };
beforeAll(() => pf.initPathfinding());

// The doors that the account's door policy shuts on a walk from `from` to `to` (world/pathfinding.ts installDoorPolicy).
const policyDoors = (from: Tile, to: Tile): DoorInfo[] =>
    blockedDoorsNear(from, to, ACCOUNT).flatMap(b => (b.whenAxis === undefined ? [pf.getDoorAt(b.level, b.x, b.z)].filter((d): d is DoorInfo => !!d) : []));
// The walker's query: the policy doors and the extra shut doors closed.
const walkerQuery = (from: Tile, to: Tile): StartDoorPathQuery => async shut =>
    pf.findLongPath(from.level, from.x, from.z, to.x, to.z, 500, [...policyDoors(from, to), ...shut]);
// Every door open except the shut ones: the query of the first version of the guard.
const bareQuery = (from: Tile, to: Tile): StartDoorPathQuery => async shut => pf.findLongPath(from.level, from.x, from.z, to.x, to.z, 500, shut);

test('a door beside the start that the path does not go through is found, and a door it goes through is not', async () => {
    const inside = await uncrossedStartDoors(pf.getDoorAt, walkerQuery(INSIDE, ROOM), INSIDE, ROOM);
    expect(inside.map(d => [d.x, d.z])).toEqual([[2601, 9482]]);
    // The SDK walker would open it: findDoorsAlongPath lists it beside the first waypoint.
    expect(pf.findDoorsAlongPath(pf.findLongPath(0, INSIDE.x, INSIDE.z, ROOM.x, ROOM.z, 500)).map(d => [d.x, d.z])).toContainEqual([2601, 9482]);
    expect(await uncrossedStartDoors(pf.getDoorAt, walkerQuery(OUTSIDE, ROOM), OUTSIDE, ROOM)).toEqual([]);
    // A start one tile from the door, inside the room.
    const near = { x: 2601, z: 9483, level: 0 };
    expect((await uncrossedStartDoors(pf.getDoorAt, walkerQuery(near, ROOM), near, ROOM)).map(d => [d.x, d.z])).toEqual([[2601, 9482]]);
    // No door within a tile of the start: no path search.
    let searches = 0;
    expect(await uncrossedStartDoors(() => undefined, async () => { searches++; return []; }, { x: 3222, z: 3218, level: 0 }, ROOM)).toEqual([]);
    expect(searches).toBe(0);
});

test('the Clock Tower door is the way out under the account door policy, so it is not blocked', async () => {
    for (const from of [TOWER, TOWER_FIRST]) {
        // Every door open, the path goes out through the closet key door and not through 2567,3245.
        expect((await uncrossedStartDoors(pf.getDoorAt, bareQuery(from, HAZEEL), from, HAZEEL)).map(d => [d.x, d.z])).toEqual([[2567, 3245]]);
        // The walker shuts the closet door: its path goes through 2567,3245, and with that door shut it finds no way out.
        const open = await walkerQuery(from, HAZEEL)([]);
        expect(open.at(-1)).toEqual({ ...HAZEEL });
        expect(await uncrossedStartDoors(pf.getDoorAt, walkerQuery(from, HAZEEL), from, HAZEEL)).toEqual([]);
    }
});

test('an empty or short open path blocks no door', async () => {
    const shutQueries: number[] = [];
    const counted = (path: { x: number; z: number }[]): StartDoorPathQuery => async shut => { shutQueries.push(shut.length); return path; };
    // Empty with every door open and with the door shut: the same length and end, but it says nothing about the door.
    expect(await uncrossedStartDoors(pf.getDoorAt, counted([]), TOWER, HAZEEL)).toEqual([]);
    // A path that stops 10 tiles short.
    expect(await uncrossedStartDoors(pf.getDoorAt, counted([{ x: 2566, z: 3261 }]), TOWER, HAZEEL)).toEqual([]);
    expect(shutQueries).toEqual([0, 0]);
    // A shut path that stops short blocks nothing either.
    const shortWhenShut: StartDoorPathQuery = async shut => (shut.length ? [{ x: 2566, z: 3261 }] : [{ x: 2566, z: 3271 }]);
    expect(await uncrossedStartDoors(pf.getDoorAt, shortWhenShut, TOWER, HAZEEL)).toEqual([]);
    // The end of the path is next to the goal: the goal tile of the Yanille walk is not walkable.
    expect(pf.isTileWalkable(0, ROOM.x, ROOM.z)).toBe(false);
});

// An SDK session with the SDK's own temporary door list and the walker's query.
const sdkAt = (t: Tile, policy: boolean) => {
    const list = new pf.TemporaryDoorBlocklist(), ttls: [number, number, number | undefined][] = [];
    return {
        list, ttls,
        getState: () => ({ player: { worldX: t.x, worldZ: t.z, level: t.level } }),
        blockDoorTemporarily(level: number, x: number, z: number, ttlMs?: number) {
            const d = pf.getDoorAt(level, x, z);
            if (!d) return false;
            list.block(d, ttlMs);
            ttls.push([x, z, ttlMs]);
            return true;
        },
        isDoorTemporarilyBlocked: (level: number, x: number, z: number) => list.has(level, x, z),
        sendFindPath: async (dx: number, dz: number, max?: number) =>
            ({ waypoints: pf.findLongPath(t.level, t.x, t.z, dx, dz, max, [...(policy ? policyDoors(t, { x: dx, z: dz, level: t.level }) : []), ...list.active()]) }),
    };
};

test('the walk blocks the uncrossed start doors in the SDK session before walkTo', async () => {
    const yanille = sdkAt(INSIDE, true);
    expect((await blockUncrossedStartDoors(yanille, ROOM)).map(d => [d.x, d.z])).toEqual([[2601, 9482]]);
    expect(yanille.list.active().map(d => [d.x, d.z])).toEqual([[2601, 9482]]);
    expect(yanille.ttls.at(-1)).toEqual([2601, 9482, START_DOOR_BLOCK_MS]);
    // A door that the session blocks already is left as it is.
    const before = yanille.ttls.length;
    expect(await blockUncrossedStartDoors(yanille, ROOM)).toEqual([]);
    expect(yanille.ttls.length).toBe(before);

    // The Clock Tower walk: the shut-door query must not leave the door blocked.
    const tower = sdkAt(TOWER, true);
    expect(await blockUncrossedStartDoors(tower, HAZEEL)).toEqual([]);
    expect(tower.list.active()).toEqual([]);
    expect((await tower.sendFindPath(HAZEEL.x, HAZEEL.z)).waypoints.at(-1)).toEqual({ ...HAZEEL });

    expect(await blockUncrossedStartDoors(sdkAt(OUTSIDE, true), ROOM)).toEqual([]);
    expect(await blockUncrossedStartDoors(sdkAt(INSIDE, true), { ...ROOM, level: 1 })).toEqual([]);
    const { sendFindPath: _, ...noQuery } = sdkAt(INSIDE, true);
    expect(await blockUncrossedStartDoors(noQuery, ROOM)).toEqual([]);
    // A failed query blocks nothing and leaves no door blocked.
    const failing = { ...sdkAt(INSIDE, true), sendFindPath: async () => { throw Error('route-service timeout'); } };
    expect(await blockUncrossedStartDoors(failing, ROOM)).toEqual([]);
    expect(failing.list.active()).toEqual([]);
});

// Route chain 50101257592 seeds 7 and 9, the Goblin Diplomacy sweep in Aggie's house: the walk from 3087,3258 to Aggie at
// 3086,3259 blocked the house door 3088,3258, and the walk to 3047,3256 after it had no way out.
test('the walk ends its start door blocks, so a later walk from the same place can go through the door', async () => {
    const AGGIE_DOOR_SIDE = { x: 3087, z: 3258, level: 0 }, AGGIE = { x: 3086, z: 3259, level: 0 }, WEST = { x: 3047, z: 3256, level: 0 };
    const house = sdkAt(AGGIE_DOOR_SIDE, true);
    const doors = await blockUncrossedStartDoors(house, AGGIE);
    expect(doors.map(d => [d.x, d.z])).toEqual([[3088, 3258]]);
    const out = async () => (await house.sendFindPath(WEST.x, WEST.z, 500)).waypoints.at(-1)!;
    const near = (p: { x: number; z: number }) => Math.max(Math.abs(p.x - WEST.x), Math.abs(p.z - WEST.z)) <= 1;
    expect(near(await out())).toBe(false);
    releaseStartDoors(house, doors);
    expect(house.list.active()).toEqual([]);
    expect(house.ttls.at(-1)).toEqual([3088, 3258, 0]);
    expect(near(await out())).toBe(true);
});

// Route chain 50104535293 seeds 7 and 8: with the release in walkTo's finally only, the same walk still left the door
// blocked. checked() ends the leg on the tile and aborts its context, and walkTo then need not settle.
test('the walk leg ends its start door blocks when the leg ends, though walkTo never settles', async () => {
    const AGGIE_DOOR_SIDE = { x: 3087, z: 3258, level: 0 }, AGGIE = { x: 3086, z: 3259, level: 0 };
    const house = sdkAt(AGGIE_DOOR_SIDE, true);
    let at = AGGIE_DOOR_SIDE, tick = 0, walks = 0;
    const listeners = new Set<() => void>();
    const s = {
        sdk: { ...house, getState: () => ({ tick, player: { worldX: at.x, worldZ: at.z, level: at.level } }) },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bot: {
            walkTo: () => { walks++; return new Promise<unknown>(() => {}); },
            interactLoc: async () => ({}),
        },
    };
    const leg = walkLeg(s, AGGIE, {}, 0);
    for (let i = 0; i < 20 && walks === 0; i++) await Bun.sleep(1);
    expect(walks).toBe(1);
    expect(house.list.active().map(d => [d.x, d.z])).toEqual([[3088, 3258]]);
    at = AGGIE;
    tick++;
    for (const cb of [...listeners]) cb();
    expect(await leg).toMatchObject({ ok: true });
    expect(house.list.active()).toEqual([]);
});
