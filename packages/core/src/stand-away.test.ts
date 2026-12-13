import { expect, test } from 'bun:test';
import { chooseStandAway } from './stand-away';

// Sir Vyvin's cupboard (2984,3336, level 2): forceapproach=east at angle 1 leaves the south side, so the stand tiles
// are 2984,3335 and 2985,3335. The room is the 12 tiles behind the shut door (sdk/collision-data.json).
const STANDS = [{ x: 2984, z: 3335 }, { x: 2985, z: 3335 }];
const ROOM = [
    [2981, 3334], [2981, 3335], [2981, 3336], [2982, 3334], [2982, 3335], [2982, 3336],
    [2983, 3334], [2983, 3335], [2983, 3336], [2984, 3334], [2984, 3335], [2985, 3335],
].map(([x, z]) => ({ x: x!, z: z! }));

test('Vyvin on his spawn tile beside the west stand: the east stand is 2 tiles off', () => {
    expect(chooseStandAway(STANDS, { x: 2983, z: 3335 }, { x: 2984, z: 3335 }, ROOM)).toEqual({ kind: 'act', tile: { x: 2985, z: 3335 } });
});

test('both stands clear: the player stays on its own stand tile', () => {
    expect(chooseStandAway(STANDS, { x: 2981, z: 3336 }, { x: 2984, z: 3335 }, ROOM)).toEqual({ kind: 'act', tile: { x: 2984, z: 3335 } });
    expect(chooseStandAway(STANDS, { x: 2981, z: 3336 }, { x: 2985, z: 3335 }, ROOM)).toEqual({ kind: 'act', tile: { x: 2985, z: 3335 } });
});

test('no NPC seen: act from the nearest stand', () => {
    expect(chooseStandAway(STANDS, undefined, { x: 2982, z: 3335 }, ROOM)).toEqual({ kind: 'act', tile: { x: 2984, z: 3335 } });
});

test('Vyvin within 1 tile of both stands: wait on the room tile farthest from him', () => {
    const got = chooseStandAway(STANDS, { x: 2984, z: 3334 }, { x: 2984, z: 3335 }, ROOM);
    expect(got?.kind).toBe('wait');
    expect(got && Math.max(Math.abs(got.tile.x - 2984), Math.abs(got.tile.z - 3334))).toBe(3);
    // Ties go to the tile nearest the player: 2981,3335 and 2981,3336 are 3 tiles from the player, 2981,3334 too;
    // the sort is stable, so the first room tile wins.
    expect(got?.tile).toEqual({ x: 2981, z: 3334 });
});

test('Vyvin on the east stand: the west stand is 1 tile off, so the player waits away from him', () => {
    expect(chooseStandAway(STANDS, { x: 2985, z: 3335 }, { x: 2984, z: 3335 }, ROOM)?.kind).toBe('wait');
});

test('the wait tile is never the NPC tile, and no room gives the player tile', () => {
    expect(chooseStandAway(STANDS, { x: 2984, z: 3334 }, { x: 2984, z: 3335 })).toEqual({ kind: 'wait', tile: { x: 2984, z: 3335 } });
    expect(chooseStandAway([{ x: 1, z: 1 }], { x: 1, z: 1 }, { x: 1, z: 1 })).toBeNull();
});
