import { meleeGap, npcDead, PROTECT } from '../../../core/src/prayer-guard';

// The junior's death animation is the last opportunity to switch before the
// dialogue and spawn camera. The first active form starts in applayer2.
export function juniorDefeated(n: any, st: any): boolean {
    return n?.id === 1347 && npcDead(n, st);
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
