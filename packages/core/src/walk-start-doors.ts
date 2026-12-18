// The SDK walkTo (vendor/rs-sdk/sdk/actions.ts) opens each door that findDoorsAlongPath lists: a door on or beside a
// waypoint, whether or not the path goes through it. A door beside the start that the path does not go through can be
// a door locked on one side that the account just came through. Its Open option then takes the account back out, and
// from that side the door is locked. Live IronKilt plan-61: after the Pick Lock into the Yanille druid room the walk to
// 2613,9485 opened loc_2559 (lock_inversed) at 2601,9482, went out to 2601,9481 and failed "stops 9 tiles short". On
// practice the door is an invisible wall for 3 ticks after the pick (open_and_close_door), and the lockstep walk starts
// inside them, so practice did not see it.
// This blocks such doors in the SDK session for the start of the walk, and walkTo does not open a blocked door. An SDK
// version of the same filter (Giftedx/rs-sdk PR 27, closed) gave the same ticks on extra:door-pick-walk-yanille (hosted
// runs 50192617885 and 50192619256: 13, 24, 13 on seeds 7, 8, 9), so the guard stays here.
//
// The paths come from the query that walkTo itself uses (sdk.sendFindPath): the account's door policy
// (world/pathfinding.ts installDoorPolicy) shuts the doors that the account cannot open. A bare findLongPath opens every
// door. Live HaggisIron in the Clock Tower at 2566,3245: the bare path to 2566,3271 goes out through the closet door at
// 2566,3237 (a key door that the account cannot open), so the door at 2567,3245 looked uncrossed. walkTo, with that door
// and the closet door shut, found no path ("PATHFINDING FAILED: no waypoints"), and the quest stage failed.
import type { DoorInfo } from '../../../vendor/rs-sdk/sdk/pathfinding';
import type { Tile } from './world-types';

type Step = { x: number; z: number };
// The waypoints of a path from the start with `shut` doors closed in addition to those of the walker's own query.
export type StartDoorPathQuery = (shut: readonly DoorInfo[]) => Promise<ReadonlyArray<Step>>;
export type DoorLookup = (level: number, x: number, z: number) => DoorInfo | undefined;

// Long enough for walkTo to pass the waypoints near the start. The walk leg ends the block when it ends (walk-leg.ts,
// releaseStartDoors): on the lockstep bench 15 s are many ticks, and a later walk from the same place can need the door.
export const START_DOOR_BLOCK_MS = 15_000;

const pathEnd = (from: Tile, path: ReadonlyArray<Step>) => {
    let len = 0, x = from.x, z = from.z;
    for (const p of path) {
        len += Math.max(Math.abs(p.x - x), Math.abs(p.z - z));
        x = p.x; z = p.z;
    }
    return { len, x, z };
};

// A path that walkTo can finish: it has a waypoint, and its end is within `reach` tiles of the goal.
const reaches = (path: ReadonlyArray<Step>, to: Tile, reach: number): boolean => {
    const end = path[path.length - 1];
    return !!end && Math.max(Math.abs(end.x - to.x), Math.abs(end.z - to.z)) <= reach;
};

// The doors on or next to the start tile that the path to the goal does not go through. A door is uncrossed only when
// the path with every door open reaches the goal, and the path with that door shut also reaches it, with the same
// length and end. An empty or short path tells nothing about a door: no door is blocked then.
export async function uncrossedStartDoors(doorAt: DoorLookup, query: StartDoorPathQuery, from: Tile, to: Tile, reach = 1): Promise<DoorInfo[]> {
    const doors: DoorInfo[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const door = doorAt(from.level, from.x + dx, from.z + dz);
        if (door) doors.push(door);
    }
    if (!doors.length) return [];
    const openPath = await query([]);
    if (!reaches(openPath, to, reach)) return [];
    const open = pathEnd(from, openPath);
    const out: DoorInfo[] = [];
    for (const door of doors) {
        const shutPath = await query([door]);
        if (!reaches(shutPath, to, reach)) continue;
        const shut = pathEnd(from, shutPath);
        if (shut.len === open.len && shut.x === open.x && shut.z === open.z) out.push(door);
    }
    return out;
}

type DoorBlockingSdk = {
    getState(): { player?: { worldX: number; worldZ: number; level: number } | null } | null | undefined;
    blockDoorTemporarily?(level: number, x: number, z: number, ttlMs?: number): boolean;
    isDoorTemporarilyBlocked?(level: number, x: number, z: number): boolean;
    sendFindPath?(destX: number, destZ: number, maxWaypoints?: number): Promise<{ waypoints?: ReadonlyArray<Step> | null }>;
};

let sdkDoorAt: DoorLookup | null = null;
const loadDoorAt = (): DoorLookup => sdkDoorAt ??= (require('../../../vendor/rs-sdk/sdk/pathfinding') as { getDoorAt: DoorLookup }).getDoorAt;

// Blocks the uncrossed start doors of a walk to `to` in the SDK session. Returns the doors it blocked. A door that the
// session blocks already is no candidate. A failed path query blocks nothing.
export async function blockUncrossedStartDoors(sdk: DoorBlockingSdk, to: Tile, reach = 1, doorAt: DoorLookup = loadDoorAt()): Promise<DoorInfo[]> {
    const p = sdk.getState()?.player;
    if (!p || !sdk.blockDoorTemporarily || !sdk.sendFindPath || p.level !== to.level) return [];
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const block = sdk.blockDoorTemporarily.bind(sdk), find = sdk.sendFindPath.bind(sdk);
    const candidate: DoorLookup = (level, x, z) => (sdk.isDoorTemporarilyBlocked?.(level, x, z) ? undefined : doorAt(level, x, z));
    // Shuts each door for one walker query. A TTL of 0 ends the block at once (TemporaryDoorBlocklist drops expired entries).
    const query: StartDoorPathQuery = async shut => {
        for (const d of shut) block(d.level, d.x, d.z, START_DOOR_BLOCK_MS);
        try { return (await find(to.x, to.z, 500)).waypoints ?? []; }
        finally { for (const d of shut) block(d.level, d.x, d.z, 0); }
    };
    let doors: DoorInfo[];
    try { doors = await uncrossedStartDoors(candidate, query, from, to, Math.max(1, reach)); }
    catch { return []; }
    for (const d of doors) block(d.level, d.x, d.z, START_DOOR_BLOCK_MS);
    if (doors.length) console.log(`WALK_START_DOOR_BLOCK ${JSON.stringify({ from, to, doors: doors.map(d => ({ x: d.x, z: d.z })) })}`);
    return doors;
}

// Ends the blocks of blockUncrossedStartDoors once the walk is over. Route chain 50101257592 seeds 7 and 9: a walk inside
// Aggie's house at 3087,3258 blocked its only door, 3088,3258. The Goblin Diplomacy sweep's next walk, 3 NPC talks
// later, found no way out and failed "walk rejected 3 times".
export function releaseStartDoors(sdk: Pick<DoorBlockingSdk, 'blockDoorTemporarily'>, doors: readonly DoorInfo[]): void {
    for (const d of doors) sdk.blockDoorTemporarily?.(d.level, d.x, d.z, 0);
}
