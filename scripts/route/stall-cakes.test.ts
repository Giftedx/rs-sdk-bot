import { expect, test } from 'bun:test';
import { CAKE, pickBakerStallTile, stallBlockerSight, stallPause, tileWatchedNextTick, type BakerNpc, type BakerStallLoc } from './stall-cakes';
import { shouldWaitOffline } from '../../packages/core/src/wait-offline';

test('an unsafe market requests a bounded off-clock wait and stops on unchanged inventory', () => {
    expect(stallPause(8, 9, 8, 8)).toBeNull();
    expect(stallPause(9, 9, 20, 8)).toBeNull();
    const reason = stallPause(8, 9, 16, 8)!;
    expect(shouldWaitOffline(reason, 0)).toBe(32);
    expect(shouldWaitOffline(reason, 1, reason)).toBeNull();
    expect(shouldWaitOffline(reason, 1, stallPause(7, 9, 16, 8)!)).toBe(32);
});
import type { StallRecipe } from '../../packages/workers/src/gather';

const RECIPE: StallRecipe = {
    name: 'stealing_bakery_stall',
    loc: 2561,
    level: 5,
    respawn: 8,
    loot: [CAKE, 2309, 1901],
    questGate: false,
    owners: [571],
    guards: [32],
};

const WEST_STALL: BakerStallLoc = {
    id: 2561,
    name: "Baker's stall",
    x: 2655,
    z: 3311,
    optionsWithIndex: [{ text: 'Steal-from', opIndex: 2 }],
};

const EAST_STALL: BakerStallLoc = {
    id: 2561,
    name: "Baker's stall",
    x: 2667,
    z: 3312,
    optionsWithIndex: [{ text: 'Steal-from', opIndex: 2 }],
};

test('both bakery workers distinguish a screened guard from a guard one step outside sight range', () => {
    const tile = { x: 2655, z: 3313 };
    const guard = { id: 32, name: 'Guard', x: 2655, z: 3308, inCombat: false };
    const sight = stallBlockerSight([WEST_STALL]);
    expect(tileWatchedNextTick(tile, [guard], RECIPE, sight)).toBe(false);
    expect(tileWatchedNextTick(tile, [guard], RECIPE, () => true)).toBe(true);
    expect(tileWatchedNextTick(tile, [{ ...guard, z: 3319 }], RECIPE, sight)).toBe(true);
    expect(tileWatchedNextTick(tile, [{ ...guard, z: 3320 }], RECIPE, sight)).toBe(false);
});

test('pickBakerStallTile uses north side of west stall when baker is directly south behind the stall', () => {
    const bakerSouth: BakerNpc[] = [{ id: 571, name: 'Baker', x: 2655, z: 3308, inCombat: false }];
    const pick = pickBakerStallTile(
        [WEST_STALL],
        bakerSouth,
        { x: 2655, z: 3313 },
        () => false,
        RECIPE,
        stallBlockerSight([WEST_STALL]),
    );
    expect(pick).toBeDefined();
    expect(pick!.tile.z).toBe(3313);
});

test('pickBakerStallTile avoids tiles watched by an out-of-combat guard and switches to the east stall', () => {
    const guardSouthWest: BakerNpc[] = [{ id: 32, name: 'Guard', x: 2654, z: 3310, inCombat: false }];
    const bakerNorthEast: BakerNpc[] = [{ id: 571, name: 'Baker', x: 2657, z: 3313, inCombat: false }];
    // West stall is watched on all sides by guard (SW) + baker (NE); east stall is > 5 tiles away and safe.
    const pick = pickBakerStallTile(
        [WEST_STALL, EAST_STALL],
        [...guardSouthWest, ...bakerNorthEast],
        { x: 2655, z: 3310 },
        () => false,
        RECIPE,
        stallBlockerSight([WEST_STALL, EAST_STALL]),
    );
    expect(pick).toBeDefined();
    expect(pick!.loc).toBe(EAST_STALL);
});
