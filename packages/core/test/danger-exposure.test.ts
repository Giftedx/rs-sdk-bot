import { expect, test } from 'bun:test';
import { npcReach, type WalkThreat } from '../src/danger';

const LOC_FLAG = 0x100;

function makeReachGrid(rockTiles: ReadonlySet<string>, losCalls: Array<{ srcW: number; srcH: number; dstW: number; dstH: number }>) {
    return {
        CollisionType: { NORMAL: 0 },
        isZoneAllocated: () => true,
        isFlagged: (x: number, z: number, _level: number, mask: number) => (mask & LOC_FLAG) !== 0 && rockTiles.has(`${x},${z}`),
        canTravel: (_level: number, x: number, z: number, dx: number, dz: number) => !rockTiles.has(`${x + dx},${z + dz}`),
        hasLineOfSight: (_level: number, _sx: number, _sz: number, _dx: number, _dz: number, sw: number, sh: number, dw: number, dh: number) => {
            losCalls.push({ srcW: sw, srcH: sh, dstW: dw, dstH: dh });
            return true;
        },
    };
}

test('npcReach blocks 2-tile diagonal solid rock corners while allowing 1-tile fences, and forwards t.size to hasLineOfSight', () => {
    const baseThreat: WalkThreat = {
        id: 9999,
        name: 'Rock Test Archer',
        x: 100,
        z: 100,
        level: 0,
        r: 4,
        vislevel: 20,
        tooStrong: false,
        distant: false,
        hitRange: 3,
        size: 2,
        maxHit: 4,
        attackRoll: 2000,
        attackRate: 4,
    };

    // 1) Diagonal rock wall along x+z=201..202 across the search box prevents walking around and blocks (100,100) -> (102,102) via corner check.
    const diagCalls: Array<{ srcW: number; srcH: number; dstW: number; dstH: number }> = [];
    const diagRocks = new Set<string>();
    for (let x = 94; x <= 106; x++) {
        diagRocks.add(`${x},${201 - x}`);
        diagRocks.add(`${x},${202 - x}`);
    }
    const diagReach = npcReach(makeReachGrid(diagRocks, diagCalls) as any, () => undefined);
    expect(diagReach(baseThreat, 102, 102)).toBe(false);
    expect(diagCalls.length).toBeGreaterThan(0);
    expect(diagCalls[0]).toEqual({ srcW: 2, srcH: 2, dstW: 1, dstH: 1 });

    // 2) A 1-tile-thick horizontal fence along z=101 across the search box prevents walking around yet allows ranged reach from (100,100) to (102,102).
    const fenceCalls: Array<{ srcW: number; srcH: number; dstW: number; dstH: number }> = [];
    const fence = new Set<string>();
    for (let x = 94; x <= 106; x++) fence.add(`${x},101`);
    const fenceReach = npcReach(makeReachGrid(fence, fenceCalls) as any, () => undefined);
    expect(fenceReach({ ...baseThreat, id: 9998, size: undefined }, 102, 102)).toBe(true);
    expect(fenceCalls[0]).toEqual({ srcW: 1, srcH: 1, dstW: 1, dstH: 1 });
});
