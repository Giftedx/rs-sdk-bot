// Zanaris on the April 2005 map: the city (map squares 37_69 and 38_69) and the ground of its cosmic altar (37_68).
// Every worker, planner and tool reads the realm from here. Its z is below 6400, so a test for "underground" by z does
// not find it, and by tile distance it lies about 1,000 tiles from the land that its door leads to.
import type { Tile } from './world-types';

const BOX = { x0: 37 * 64, x1: 39 * 64 - 1, z0: 68 * 64, z1: 70 * 64 - 1 };

export const inZanarisRealm = (p: { worldX: number; worldZ: number }): boolean =>
    p.worldX >= BOX.x0 && p.worldX <= BOX.x1 && p.worldZ >= BOX.z0 && p.worldZ <= BOX.z1;
export const inZanaris = (t: Tile): boolean => t.level === 0 && inZanarisRealm({ worldX: t.x, worldZ: t.z });

/** The swamp shed whose door (loc 2406) leads in, and where the ladder of the west side comes out. */
export const ZANARIS_SHED: Tile = { x: 3201, z: 3169, level: 0 };
export const ZANARIS_BANK: Tile = { x: 2384, z: 4458, level: 0 };
export const CHAELDAR_TILE: Tile = { x: 2444, z: 4431, level: 0 };

/** The land tile that a distance to the surface counts from: the shed for Zanaris, and the ground above a dungeon. */
export const surfaceTile = (t: Tile): Tile => inZanaris(t) ? ZANARIS_SHED : t.z >= 6400 ? { ...t, z: t.z - 6400 } : t;
