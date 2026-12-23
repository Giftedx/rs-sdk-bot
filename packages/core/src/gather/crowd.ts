// The other players around the spawns of a kill series, read from the public world feed. The feed needs no login. Players
// at one place share its respawns, so a kill there takes longer (seriesTicks in sources.ts prices it).
import { readWorldRoster, type RosterRow } from '../roster-feed';
import { isLiveWorld } from '../websocket-proxy';

type Tile = { x: number; z: number; level: number };
/** The other players near a tile. */
export type Crowd = (t: Tile) => number;

/** A player this near to a spawn shares it: the spawns of one place lie within 10 tiles of each other. */
export const CROWD_TILES = 10;
/** A gather waits at most this long for the feed, and then prices each place as empty. */
const READ_TIMEOUT_MS = 4_000;

export const crowdOf = (rows: readonly RosterRow[], account: string): Crowd => {
    const own = account.toLowerCase();
    return t => rows.filter(([, name, x, z, level]) =>
        level === t.level && Math.abs(x - t.x) <= CROWD_TILES && Math.abs(z - t.z) <= CROWD_TILES && String(name).toLowerCase() !== own).length;
};

/** One look at the live world, or undefined on a practice server and on a feed fault. */
export async function readCrowd(account: string, server: string | undefined, read: () => Promise<RosterRow[]> = () => readWorldRoster(READ_TIMEOUT_MS)): Promise<Crowd | undefined> {
    if (!isLiveWorld(server)) return undefined;
    try {
        return crowdOf(await read(), account);
    } catch {
        return undefined;
    }
}
