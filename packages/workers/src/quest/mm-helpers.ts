// Pure helpers for Monkey Madness (scripts/generated/quest-mm.ts): packet-level dialogue bursts,
// Dugopul hunt avoidance, jail lockpick patrol timing, and temple guard BFS escape.
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';

export type MmTalkToken = 'R' | number;

const USER_EVENT_CAP = 5;

export const MM_CONTINUE_BURST: readonly MmTalkToken[] = ['R', 'R', 'R', 'R', 'R'];

// mm_daero.rs2:130-145: Journey (2471) -> Return (2485) -> 10th squad (2472) -> Return (2485) -> Caranock (2473).
export const MM_DAERO_TOPICS_TICK1: readonly MmTalkToken[] = [2471, 2485, 2472, 2485, 2473];

// mm_daero.rs2:143-216: Return (2485) -> Leave (2485) -> 2 continues -> "Who is it?" (2461).
export const MM_DAERO_LEAVE_TICK2: readonly MmTalkToken[] = [2485, 2485, 'R', 'R', 2461];

export type SpiritTreeKind = 'varrock' | 'village' | 'stronghold';

/**
 * Packet sequence for spirit_tree.rs2 travel menus (`varrock`: young tree to village;
 * `village`: Gnome Village tree to Stronghold; `stronghold`: Stronghold tree to Khazard).
 */
export function spiritTreeBurst(kind: SpiritTreeKind, step: 1 | 2): readonly MmTalkToken[] {
    if (kind === 'varrock') return ['R', 'R', 2461, 'R', 'R'];
    return step === 1 ? ['R', 'R', 2462, 'R', 'R'] : ['R', 2473, 'R'];
}

/** Single-tick gnome_glider.rs2 sequence: select glider option then click destination component. */
export function gliderPilotBurst(choiceComId: number, destComId: number): readonly MmTalkToken[] {
    return [choiceComId, 'R', 'R', destComId];
}

/** Flush up to 5 dialogue tokens ('R' = RESUME_PAUSEBUTTON, number = IF_BUTTON) in one tick. */
export function sendMmTalkTokens(client: unknown, tokens: readonly MmTalkToken[]): number {
    const c = client as {
        chatModalId?: number;
        writeOpcode?: (opcode: number) => void;
        out?: { p2?: (value: number) => void };
        flush?: () => void;
    } | undefined;
    if (!c || typeof c.writeOpcode !== 'function' || typeof c.out?.p2 !== 'function') return 0;
    const batch = tokens.slice(0, USER_EVENT_CAP);
    if (batch.length === 0) return 0;
    const modalId = typeof c.chatModalId === 'number' && c.chatModalId !== -1 ? c.chatModalId : 0;
    for (const token of batch) {
        if (token === 'R') {
            c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
            c.out.p2(modalId);
        } else {
            c.writeOpcode(ClientProt.IF_BUTTON);
            c.out.p2(token);
        }
    }
    c.flush?.();
    return batch.length;
}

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

/**
 * Local BFS inside the temple trapdoor room (m43_43.jm2) accounting for 2x2 guard footprints,
 * impassable ladder (2805,2785, forceapproach=east from 2806,2785), and open trapdoor (2807,2785).
 */
export function planTempleEscape(
    pos: { x: number; z: number },
    guards: readonly GuardFootprint[],
): TempleEscapePlan {
    if (pos.x < TEMPLE_MIN_X || pos.x > TEMPLE_MAX_X || pos.z < TEMPLE_MIN_Z || pos.z > TEMPLE_MAX_Z) {
        return { kind: 'floor', target: { x: 2801, z: Math.max(TEMPLE_MIN_Z, Math.min(TEMPLE_MAX_Z, pos.z)) } };
    }
    const blocked = (x: number, z: number): boolean => {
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
    if (Math.max(Math.abs(pos.x - TRAPDOOR_TILE.x), Math.abs(pos.z - TRAPDOOR_TILE.z)) <= 1) {
        return { kind: 'trapdoor' };
    }
    return { kind: 'wait' };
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
