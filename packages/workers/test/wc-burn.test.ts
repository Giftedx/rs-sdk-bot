import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadCollision } from '../../knowledge/src/loc-reach';
import { contentRoot } from '../../knowledge/src/paths';
import { xpForLevel } from '../../planner/src/curve';
import { BURN_LINES, burnLineTiles, burnLogsNeeded, burnNow, burnXpGuess, canBurn, nextBurnTile } from '../src/gather/wc-burn';

test('burn line tiles follow each row in its direction', () => {
    const tiles = burnLineTiles([{ z: 10, sx: 5, ex: 3 }, { z: 9, sx: 3, ex: 5 }]);
    expect(tiles).toEqual([{ x: 5, z: 10 }, { x: 4, z: 10 }, { x: 3, z: 10 }, { x: 3, z: 9 }, { x: 4, z: 9 }, { x: 5, z: 9 }]);
});

test('the Draynor line snakes west on z 3238, then east on z 3237, and stays 13 tiles from the jail guard', () => {
    const tiles = burnLineTiles(BURN_LINES.draynor!);
    expect(tiles.length).toBe(26);
    expect(tiles[12]).toEqual({ x: 3084, z: 3238 });
    expect(tiles[13]).toEqual({ x: 3084, z: 3237 });
    for (const t of tiles) expect(Math.max(Math.abs(t.x - 3109), Math.abs(t.z - 3237))).toBeGreaterThan(12);
    // Outside the Draynor bank zone, where no fire lights (bank_zones.dbrow 0_48_50_16_40 to 0_48_50_25_46).
    for (const t of tiles) expect(t.x >= 3088 && t.x <= 3097 && t.z >= 3240 && t.z <= 3246).toBe(false);
});

const COLLISION = join(contentRoot(), '..', '..', 'sdk', 'collision-data.json');
test.skipIf(!existsSync(COLLISION))('every Draynor line tile is open, and the willow blocks the tile west of each row end', () => {
    const c = loadCollision()!;
    const WALK_BLOCKED = 0x240100;
    for (const t of burnLineTiles(BURN_LINES.draynor!)) expect(c.at(t.x, t.z, 0) & WALK_BLOCKED).toBe(0);
    // The willow at 3082,3237 (2x2) pushes the last fire of z 3238 south and the first fire of z 3237 east.
    expect(c.at(3083, 3238, 0) & WALK_BLOCKED).not.toBe(0);
    expect(c.at(3083, 3237, 0) & WALK_BLOCKED).not.toBe(0);
});

test('nextBurnTile skips blocked tiles and wraps', () => {
    const tiles = [{ x: 1, z: 0 }, { x: 2, z: 0 }, { x: 3, z: 0 }];
    expect(nextBurnTile(tiles, 1, t => t.x === 2)).toBe(2);
    expect(nextBurnTile(tiles, 2, t => t.x === 3)).toBe(0);
    expect(nextBurnTile(tiles, 0, () => true)).toBe(-1);
});

test('willow logs: 2,250 XP, Firemaking 30, and 441 take Firemaking 30 to 99', () => {
    expect(burnXpGuess(1519)).toBe(2250);
    expect(canBurn(1519, 29)).toBe(false);
    expect(canBurn(1519, 30)).toBe(true);
    expect(canBurn(1511, 99)).toBe(false); // normal logs stay for the knife
    expect(burnLogsNeeded(xpForLevel(99), xpForLevel(30), 2250)).toBe(441);
    expect(burnLogsNeeded(100, 100, 2250)).toBe(0);
});

test('burnNow burns a full pack up to the need, or the last logs once they make up the target', () => {
    expect(burnNow({ burnable: 25, need: 441, packFull: true })).toBe(25);
    expect(burnNow({ burnable: 25, need: 7, packFull: true })).toBe(7);
    expect(burnNow({ burnable: 7, need: 7, packFull: false })).toBe(7);
    expect(burnNow({ burnable: 6, need: 7, packFull: false })).toBe(0);
    expect(burnNow({ burnable: 25, need: 0, packFull: true })).toBe(0);
    expect(burnNow({ burnable: 0, need: 9, packFull: true })).toBe(0);
});
