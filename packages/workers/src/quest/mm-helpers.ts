// Pure spatial and patrol helpers for Monkey Madness (scripts/generated/quest-mm.ts):
// Dugopul corridor staging, temple guard 2x2 BFS escape, and jail patrol lockpick timing.

export interface Point2D {
    x: number;
    z: number;
    tol?: number;
}

const SLEEPING_GUARD_BYPASS: readonly Point2D[] = [
    { x: 2749, z: 2800, tol: 1 },
    { x: 2751, z: 2787, tol: 1 },
    { x: 2770, z: 2782, tol: 1 },
    { x: 2771, z: 2770, tol: 1 },
    { x: 2779, z: 2764, tol: 1 },
];

/**
 * Walkable staging waypoints to (2791,2747) on the SW corridor outside Dugopul's 10-tile hunt range
 * (mm_dugopul.rs2:1-24, spawn 2802,2746) before sprinting straight to mm_bridge_ladder (2803,2734).
 */
export function bridgeStagingWaypoints(from: { x: number; z: number }): Point2D[] {
    if (from.z <= 2748 && from.x >= 2789) return [];
    const prefix = from.x < 2760 ? [...SLEEPING_GUARD_BYPASS] : [];
    return [...prefix, { x: 2786, z: 2758, tol: 1 }, { x: 2791, z: 2747, tol: 1 }];
}

export interface GuardFootprint {
    x: number;
    z: number;
    size?: number;
}

export type TempleEscapePlan =
    | { kind: 'floor'; target: { x: number; z: number } }
    | { kind: 'ladder' }
    | { kind: 'trapdoor' }
    | { kind: 'wait' };

const TEMPLE_MIN_X = 2801;
const TEMPLE_MAX_X = 2807;
const TEMPLE_MIN_Z = 2782;
const TEMPLE_MAX_Z = 2788;
const LADDER_TILE = { x: 2805, z: 2785 };
const LADDER_APPROACH = { x: 2806, z: 2785 };
const TRAPDOOR_TILE = { x: 2807, z: 2785 };
// The east corridor's top, which runs south out of the temple: 2807,2782 -> 2808,2782 -> 2808,2781. A wall shuts the
// tiles east of x 2807 further north off from the room (2807,2784 to 2808,2784 has no path).
const CORRIDOR_TOP = { x: 2808, z: 2781 };
const isCorridor = (x: number, z: number): boolean => x === 2808 && (z === 2781 || z === 2782);

/**
 * Local BFS inside the temple trapdoor room (m43_43.jm2) accounting for 2x2 guard footprints,
 * impassable ladder (2805,2785, forceapproach=east from 2806,2785), and open trapdoor (2807,2785).
 * Ways out, best first: the floor (x 2801-2802), the ladder, the east corridor's top (2808,2781).
 */
export function planTempleEscape(
    pos: { x: number; z: number },
    guards: readonly GuardFootprint[],
): TempleEscapePlan {
    if (isCorridor(pos.x, pos.z)) return { kind: 'floor', target: CORRIDOR_TOP };
    if (pos.x < TEMPLE_MIN_X || pos.x > TEMPLE_MAX_X || pos.z < TEMPLE_MIN_Z || pos.z > TEMPLE_MAX_Z) {
        return { kind: 'floor', target: { x: 2801, z: Math.max(TEMPLE_MIN_Z, Math.min(TEMPLE_MAX_Z, pos.z)) } };
    }
    const blocked = (x: number, z: number): boolean => {
        if (isCorridor(x, z)) return guards.some(g => x >= g.x && x < g.x + (g.size ?? 2) && z >= g.z && z < g.z + (g.size ?? 2));
        if (x < TEMPLE_MIN_X || x > TEMPLE_MAX_X || z < TEMPLE_MIN_Z || z > TEMPLE_MAX_Z) return true;
        if (x === pos.x && z === pos.z) return false;
        if (x === LADDER_TILE.x && z === LADDER_TILE.z) return true;
        if (x === TRAPDOOR_TILE.x && z === TRAPDOOR_TILE.z) return true;
        for (const g of guards) {
            const sz = g.size ?? 2;
            if (x >= g.x && x < g.x + sz && z >= g.z && z < g.z + sz) return true;
        }
        return false;
    };

    const key = (x: number, z: number): number => (x - TEMPLE_MIN_X) * 16 + (z - TEMPLE_MIN_Z);
    const seen = new Set<number>([key(pos.x, pos.z)]);
    const queue: { x: number; z: number }[] = [{ x: pos.x, z: pos.z }];
    const dirs: readonly [number, number][] = [
        [-1, 0], [1, 0], [0, -1], [0, 1],
        [-1, -1], [-1, 1], [1, -1], [1, 1],
    ];

    let floorTarget: { x: number; z: number; xScore: number; dist: number } | null = null;
    let ladderReached = pos.x === LADDER_APPROACH.x && pos.z === LADDER_APPROACH.z;
    let corridorReached = false;

    for (let head = 0; head < queue.length; head++) {
        const cur = queue[head]!;
        if (cur.x <= 2802) {
            const dist = Math.abs(cur.x - pos.x) + Math.abs(cur.z - pos.z);
            const xScore = cur.x === 2801 ? 0 : 1;
            if (!floorTarget || xScore < floorTarget.xScore || (xScore === floorTarget.xScore && dist < floorTarget.dist)) {
                floorTarget = { x: cur.x, z: cur.z, xScore, dist };
            }
        }
        if (cur.x === LADDER_APPROACH.x && cur.z === LADDER_APPROACH.z) ladderReached = true;
        if (cur.x === CORRIDOR_TOP.x && cur.z === CORRIDOR_TOP.z) corridorReached = true;

        for (const [dx, dz] of dirs) {
            const nx = cur.x + dx;
            const nz = cur.z + dz;
            if (blocked(nx, nz)) continue;
            if (dx !== 0 && dz !== 0 && (blocked(cur.x + dx, cur.z) || blocked(cur.x, cur.z + dz))) continue;
            const k = key(nx, nz);
            if (seen.has(k)) continue;
            seen.add(k);
            queue.push({ x: nx, z: nz });
        }
    }

    if (floorTarget) return { kind: 'floor', target: { x: floorTarget.x, z: floorTarget.z } };
    if (ladderReached) return { kind: 'ladder' };
    if (corridorReached) return { kind: 'floor', target: CORRIDOR_TOP };
    if (Math.max(Math.abs(pos.x - TRAPDOOR_TILE.x), Math.abs(pos.z - TRAPDOOR_TILE.z)) <= 1) {
        return { kind: 'trapdoor' };
    }
    return { kind: 'wait' };
}

/**
 * The guard to kill when the temple trapdoor room has no way out: the one whose removal gives planTempleEscape a
 * walk (to the floor or the east corridor, best) or the ladder. A guard that fights a player with no greegree stays beside it (huntmode
 * aa_aggressive_melee, quest_mm.hunt), so steps alone never pass. Null when there is a way out, or no single guard
 * blocks it.
 */
export function templeGuardToClear<G extends GuardFootprint>(pos: { x: number; z: number }, guards: readonly G[]): G | null {
    const now = planTempleEscape(pos, guards).kind;
    if (now === 'floor' || now === 'ladder') return null;
    let ladder: G | null = null;
    for (const g of guards) {
        const kind = planTempleEscape(pos, guards.filter(o => o !== g)).kind;
        if (kind === 'floor') return g;
        if (kind === 'ladder' && !ladder) ladder = g;
    }
    return ladder;
}

export interface PatrolGuardState {
    x: number;
    z: number;
    prevX?: number;
    prevZ?: number;
}

/**
 * Safe pick-lock window against the jail patrol (mm_jail.rs2:181-259): allows picking as soon as
 * no guard is in the exit lane (x 2770..2775, z 2795..2802) or a guard at x<=2770,z>=2798 is
 * already walking west into the rest room while the 3-tick lockpick completes.
 */
export function canPickJailDoor(guards: readonly PatrolGuardState[], iter: number): boolean {
    if (iter >= 180) {
        return !guards.some(g => Math.max(Math.abs(g.x - 2771), Math.abs(g.z - 2796)) <= 4);
    }
    return !guards.some(g => {
        if (g.x < 2770 || g.x > 2775 || g.z < 2795 || g.z > 2802) return false;
        const exitingWest = g.x <= 2770 && g.z >= 2798 && g.prevX !== undefined && g.x < g.prevX;
        return !exitingWest;
    });
}
