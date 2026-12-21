import { meleeGap, npcDead, PROTECT } from '../../../core/src/prayer-guard';

// The junior's death animation is the last opportunity to switch before the
// dialogue and spawn camera. The first active form starts in applayer2.
export function juniorDefeated(n: any, st: any): boolean {
    return n?.id === 1347 && npcDead(n, st);
}

// horror_lighthousekeeper.rs2:274-301 spawns jr1 (1344) -> jr2 (1345) -> jr3 (1346) -> jr4 (1347)
// across p_delay(1) steps, then p_delay(1), npc_tele, p_delay(0), npc_setmode(opplayer2) + cam_reset.
// While the spawn cutscene runs the player is delayed; clicking during it sends refused OpNpc/MoveClick packets.
// Once jr4 appears after any intro form (1344-1346), input is accepted 3 ticks later (p_delay(1) + p_delay(0)).
// If jr4 was already active on entry (lines 260-264 return with no delay), attack immediately.
export const JUNIOR_INTRO_POST_JR4_DELAY_TICKS = 3;

export function createJuniorCutsceneGate() {
    let sawIntro = false;
    let jr4At: number | null = null;
    return {
        ready(n: { id: number } | null | undefined, tick: number): boolean {
            if (!n) return false;
            if (n.id === 1344 || n.id === 1345 || n.id === 1346) {
                sawIntro = true;
                return false;
            }
            if (n.id !== 1347) return false;
            if (!sawIntro) return true;
            if (jr4At === null) jr4At = tick;
            return tick - jr4At >= JUNIOR_INTRO_POST_JR4_DELAY_TICKS;
        },
    };
}

// LiteClient renders size-three NPCs at their centre. Only the route tile
// is the southwest corner. Forms 1348–1350 are the emergence animation.
export function motherTarget(n: { id: number; x: number; z: number; tileX?: number; tileZ?: number }, st: any) {
    if (n.id < 1351 || n.id > 1356) return null;
    const x = n.tileX ?? n.x - 1, z = n.tileZ ?? n.z - 1;
    const edgeDist = meleeGap({ x, z, size: 3 }, st);
    // horror_dagannoth.rs2:62–109 switches a blocked melee swing to double
    // missiles even at point blank. Keep missiles covered while kiting.
    // One cast cycle is five ticks. Beyond five tiles the mother must
    // approach first. Retreating there can carry us out of spell range.
    return { mx: x + 1, mz: z + 1, edgeDist, kite: edgeDist <= 5, protection: PROTECT.missiles };
}

// basalt_rocks.rs2:14-19,54-56: when approaching from off-$start (e.g. spot 5 at 2518,3611 from 2522,3603),
// walking takes ceil(manhattan/2) ticks (6t) plus coord!=$start p_delay(0)+p_delay(1) (3t) plus exactmove+forcemove (4t)
// = 13 ticks total. Sizing the waitUntil retry timeout from distance avoids mid-jump refused OpLoc|delayed while
// still exiting on the exact tick the landing predicate passes (0 extra ticks).
export function basaltJumpWaitTicks(
    from: { x: number; z: number } | undefined,
    rock: { x: number; z: number },
): number {
    if (!from) return 10;
    const manhattan = Math.abs(from.x - rock.x) + Math.abs(from.z - rock.z);
    return Math.max(9, Math.min(18, Math.ceil(manhattan / 2) + 9));
}
