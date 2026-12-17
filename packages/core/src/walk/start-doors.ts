// The SDK walkTo (vendor/rs-sdk/sdk/actions.ts) opens each door that findDoorsAlongPath lists: a door on or beside a
// waypoint, whether or not the path goes through it. A door beside the start that the path does not go through can be
// a door locked on one side that the account just came through. Its Open option then takes the account back out, and
// from that side the door is locked. Live IronKilt plan-61: after the Pick Lock into the Yanille druid room the walk to
// 2613,9485 opened loc_2559 (lock_inversed) at 2601,9482, went out to 2601,9481 and failed "stops 9 tiles short". On
// practice the door is an invisible wall for 3 ticks after the pick (open_and_close_door), and the lockstep walk starts
// inside them, so practice did not see it.
// This blocks such doors in the SDK session for the start of the walk, and walkTo does not open a blocked door. It can
// go when the pinned SDK holds Giftedx/rs-sdk PR 27, in which findDoorsAlongPath keeps only the doors a path needs.
import type { DoorInfo } from '../../../../vendor/rs-sdk/sdk/pathfinding';
import type { Tile } from '../world-types';

export type StartDoorPathfinder = {
    getDoorAt(level: number, x: number, z: number): DoorInfo | undefined;
    findLongPath(level: number, srcX: number, srcZ: number, destX: number, destZ: number, maxWaypoints?: number,
        blockedDoors?: Iterable<DoorInfo>): ReadonlyArray<{ x: number; z: number; level: number }>;
};

// Long enough for walkTo to pass the waypoints near the start, short enough that a later walk through the door finds it open.
export const START_DOOR_BLOCK_MS = 15_000;

const pathEnd = (from: Tile, path: ReadonlyArray<{ x: number; z: number }>) => {
    let len = 0, x = from.x, z = from.z;
    for (const p of path) {
        len += Math.max(Math.abs(p.x - x), Math.abs(p.z - z));
        x = p.x; z = p.z;
    }
    return { len, x, z };
};

// The doors on or next to the start tile that the path to the goal does not go through: the path with the door shut
// has the same length and end.
export function uncrossedStartDoors(pf: StartDoorPathfinder, from: Tile, to: Tile): DoorInfo[] {
    const doors: DoorInfo[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const door = pf.getDoorAt(from.level, from.x + dx, from.z + dz);
        if (door) doors.push(door);
    }
    if (!doors.length) return [];
    const open = pathEnd(from, pf.findLongPath(from.level, from.x, from.z, to.x, to.z, 500));
    return doors.filter(door => {
        const shut = pathEnd(from, pf.findLongPath(from.level, from.x, from.z, to.x, to.z, 500, [door]));
        return shut.len === open.len && shut.x === open.x && shut.z === open.z;
    });
}

type DoorBlockingSdk = {
    getState(): { player?: { worldX: number; worldZ: number; level: number } | null } | null | undefined;
    blockDoorTemporarily?(level: number, x: number, z: number, ttlMs?: number): boolean;
};

let sdkPathfinder: StartDoorPathfinder | null = null;
const loadSdkPathfinder = (): StartDoorPathfinder => sdkPathfinder ??= require('../../../../vendor/rs-sdk/sdk/pathfinding') as StartDoorPathfinder;

// Blocks the uncrossed start doors of a walk to `to` in the SDK session. Returns the doors it blocked.
export function blockUncrossedStartDoors(sdk: DoorBlockingSdk, to: Tile, pf: StartDoorPathfinder = loadSdkPathfinder()): DoorInfo[] {
    const p = sdk.getState()?.player;
    if (!p || !sdk.blockDoorTemporarily || p.level !== to.level) return [];
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const doors = uncrossedStartDoors(pf, from, to);
    for (const d of doors) sdk.blockDoorTemporarily(d.level, d.x, d.z, START_DOOR_BLOCK_MS);
    if (doors.length) console.log(`WALK_START_DOOR_BLOCK ${JSON.stringify({ from, to, doors: doors.map(d => ({ x: d.x, z: d.z })) })}`);
    return doors;
}
