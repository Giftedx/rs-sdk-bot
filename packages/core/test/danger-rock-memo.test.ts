import { expect, test } from 'bun:test';
import { npcReach, type WalkThreat } from '../src/danger';

// The reach of a distant threat must equal a plain reference: a flood of the walkable tiles inside the square, then
// every tile within hit range of a walked tile that is walked itself or is in sight and not behind solid rock (the
// Bresenham rule below, with no memo: >= 2 consecutive rock tiles, or a diagonal step between two rock tiles).
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1];
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); }

function fakeGrid(seed: number) {
    const rand = rng(seed), rock = new Set<number>(), unallocated = new Set<number>(), wall = new Set<number>();
    const k = (x: number, z: number) => x * 1000 + z;
    for (let x = 60; x <= 140; x++) for (let z = 60; z <= 140; z++) {
        const v = rand();
        if (v < 0.12) rock.add(k(x, z)); else if (v < 0.15) unallocated.add(k(x, z));
        if (rand() < 0.1) wall.add(k(x, z));
    }
    let probes = 0;
    const grid = {
        isFlagged: (x: number, z: number, _l: number, mask: number) => { probes++; return (mask & 0x100) !== 0 && rock.has(k(x, z)); },
        isZoneAllocated: (x: number, z: number) => { probes++; return !unallocated.has(k(x, z)); },
        canTravel: (_l: number, x: number, z: number, dx: number, dz: number) => !wall.has(k(x + dx, z + dz)),
        hasLineOfSight: (_l: number, sx: number, sz: number, tx: number, tz: number) => ((sx * 7 + sz * 13 + tx * 17 + tz * 19) % 11) !== 0,
        changeFloor: () => {},
        CollisionType: { NORMAL: 0 },
    };
    const isRock = (x: number, z: number) => unallocated.has(k(x, z)) || rock.has(k(x, z));
    return { grid, isRock, probes: () => probes };
}

function referenceRock(isRock: (x: number, z: number) => boolean, x0: number, z0: number, x1: number, z1: number): boolean {
    let x = x0, z = z0, run = 0;
    const dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0), sx = x0 < x1 ? 1 : -1, sz = z0 < z1 ? 1 : -1;
    let err = dx - dz;
    for (;;) {
        if ((x !== x0 || z !== z0) && (x !== x1 || z !== z1)) { if (isRock(x, z)) { if (++run >= 2) return true; } else run = 0; }
        if (x === x1 && z === z1) return false;
        const e2 = 2 * err, stepX = e2 > -dz, stepZ = e2 < dx;
        if (stepX && stepZ && isRock(x + sx, z) && isRock(x, z + sz)) return true;
        if (stepX) { err -= dz; x += sx; }
        if (stepZ) { err += dx; z += sz; }
    }
}

function referenceMask(g: ReturnType<typeof fakeGrid>, t: WalkThreat): boolean[] {
    const r = t.r, side = 2 * r + 1, walk = new Array<boolean>(side * side).fill(false), queue = [[t.x, t.z]];
    walk[r * side + r] = true;
    for (let i = 0; i < queue.length; i++) {
        const [x, z] = queue[i]!;
        for (let d = 0; d < 8; d++) {
            const nx = x! + DX[d]!, nz = z! + DZ[d]!, rx = nx - t.x + r, rz = nz - t.z + r;
            if (rx < 0 || rx >= side || rz < 0 || rz >= side || walk[rx * side + rz] || !g.grid.canTravel(0, x!, z!, DX[d]!, DZ[d]!)) continue;
            walk[rx * side + rz] = true;
            queue.push([nx, nz]);
        }
    }
    const hit = t.hitRange!, out = [...walk];
    for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
        if (!walk[(x + r) * side + z + r]) continue;
        for (let ax = Math.max(-r, x - hit); ax <= Math.min(r, x + hit); ax++) for (let az = Math.max(-r, z - hit); az <= Math.min(r, z + hit); az++) {
            const i = (ax + r) * side + az + r;
            if (out[i]) continue;
            const [sx, sz, tx, tz] = [t.x + x, t.z + z, t.x + ax, t.z + az];
            if (g.grid.hasLineOfSight(0, sx, sz, tx, tz) && !referenceRock(g.isRock, sx, sz, tx, tz)) out[i] = true;
        }
    }
    return out;
}

test('npcReach of distant threats equals the unmemoized rock and sight rule on random grids, testing each window tile at most once', () => {
    let probes = 0;
    for (let seed = 1; seed <= 12; seed++) {
        const g = fakeGrid(seed);
        const t: WalkThreat = { id: 99200 + seed, name: 'Thrower', x: 100, z: 100, level: 0, r: 6 + (seed % 5), vislevel: 60, tooStrong: false, distant: true, hitRange: 3 + (seed % 6), maxHit: 5, attackRoll: 100, attackRate: 5 };
        const before = g.probes();
        // Not under a danger scope (active false), so the first query floods once and the rest read the kept mask.
        const reach = npcReach(g.grid as never, () => undefined, () => false);
        const side = 2 * t.r + 1;
        const got = Array.from({ length: side * side }, (_, i) => reach(t, t.x - t.r + Math.floor(i / side), t.z - t.r + (i % side)));
        const used = g.probes() - before;
        probes += used;
        const want = referenceMask(g, t);
        expect(got).toEqual(want);
        // Each window tile is tested at most once per flood: two probes (zone allocation and the LOC flag).
        expect(used).toBeLessThanOrEqual(2 * side * side);
    }
    expect(probes).toBeGreaterThan(0);
});
