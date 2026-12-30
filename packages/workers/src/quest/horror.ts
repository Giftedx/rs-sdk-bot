import { meleeGap, npcDead, PROTECT } from '../../../core/src/prayer-guard';

/** The planks that repair the bridge to the lighthouse (quest_horror.rs2). */
export const HORROR_PLANKS = 2;

/**
 * The planks that a visit to Razmire's store buys: the `planks` of In Search of the Myreque, and those of Horror from the Deep
 * while that quest is open. Horror from the Deep takes two from the bank, and the next plank spawns are at the Barbarian
 * Outpost, 650 ticks from the last quests in Morytania. A plank takes a free slot and at most 100 coins.
 */
export function razmireVisitPlanks(planks: number, horrorDone: boolean, freeSlots: number, coins: number): number {
    if (planks <= 0 || horrorDone) return planks;
    return Math.max(planks, Math.min(planks + HORROR_PLANKS, freeSlots, Math.floor(coins / 100)));
}

/** Behind the gate of the Barbarian Outpost (2545,3569): the yard with its hut, or the agility course south of the pipe (2552,3559). */
export function barbarianOutpost(p: { x: number; z: number; level: number } | undefined): 'yard' | 'course' | undefined {
    if (!p || p.level !== 0) return undefined;
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (within(2529, 2545, 3542, 3556) || within(2546, 2553, 3542, 3555) || within(2550, 2553, 3556, 3559)) return 'course';
    return within(2546, 2555, 3556, 3573) ? 'yard' : undefined;
}
export const OUTPOST_GATE = { id: 2116, x: 2545, z: 3569 } as const;
export const OUTPOST_PIPE = { id: 2287, x: 2552, z: 3559 } as const;
export const OUTPOST_WEST = { x: 2544, z: 3569, level: 0 } as const;

// The junior's death animation is the last opportunity to switch before the
// dialogue and spawn camera. The first active form starts in applayer2.
export function juniorDefeated(n: any, st: any): boolean {
    return n?.id === 1347 && npcDead(n, st);
}

/** The ticks without the junior in view that end its fight when nobody saw it die. */
export const JUNIOR_GONE_TICKS = 5;

/**
 * Whether the junior's fight is over: its death showed and it is gone, or it was out of view for JUNIOR_GONE_TICKS. One state of
 * the spawn cutscene can lack it. In hosted run 51785175679, seed 7, the bot took that for its death, and the mother does not
 * come while the junior lives (horror_dagannoth.rs2 spawn_dagmother).
 */
export function createJuniorFight(): (n: any, st: any) => boolean {
    let dead = false, gone = 0;
    return (n, st) => {
        if (!n) return dead || ++gone >= JUNIOR_GONE_TICKS;
        gone = 0;
        dead ||= juniorDefeated(n, st);
        return false;
    };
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
    return Math.max(9, Math.min(24, Math.ceil(manhattan / 2) + 9));
}

export type BasaltRockStep = readonly [id: number, x: number, z: number, landed: (x: number, z: number) => boolean];

// Basalt rocks (basalt_rocks.rs2:1-10): [loc id, x, z, $final_dest landing check].
// Every jump runs ~agility_exactmove($start -> $dest) + ~forcemove($final_dest). Checking $final_dest (not $dest)
// ensures the player has finished the ~forcemove p_delay(0) before sending the next rock click (spot 6 / 4555:
// $dest = 2518,3611, $final_dest = 0_39_56_22_26 = 2518,3610).
export const HORROR_BASALT_SOUTH: readonly BasaltRockStep[] = [
    [4559, 2514, 3619, (_x, z) => z <= 3616],
    [4557, 2514, 3615, (x, z) => z <= 3612 && x >= 2514],
    [4555, 2516, 3611, (x, z) => x >= 2518 && z <= 3610],
    [4553, 2522, 3602, (_x, z) => z <= 3599],
    [4551, 2522, 3597, (_x, z) => z <= 3594],
];

/** On a rock between the shore north of the Barbarian Outpost and the lighthouse island (z 3619 and up). Only the jumps leave it. */
export const onBasaltRocks = (p: { x: number; z: number; level: number } | undefined): boolean =>
    !!p && p.level === 0 && p.x >= 2514 && p.x <= 2522 && p.z >= 3596 && p.z <= 3618;

export const HORROR_BASALT_NORTH: readonly BasaltRockStep[] = [
    [4550, 2522, 3595, (_x, z) => z >= 3598],
    [4552, 2522, 3600, (_x, z) => z >= 3603],
    [4554, 2518, 3611, (x) => x <= 2515],
    [4556, 2514, 3613, (_x, z) => z >= 3616],
    [4558, 2514, 3617, (_x, z) => z >= 3620],
];

// quest_horror.rs2:97-108: crossing BRIDGE_L (2596,3608) runs ~agility_exactmove -> (2598,3608) followed on success by
// ~forcemove(2599,3608) (2t extra p_delay), and ends BOTH pass and fail paths with stat_advance(agility, 5) on the
// final delayed=true tick. Waiting for x >= 2598 && agiXp > agiXp0 fires plank-east on the earliest delayed=false tick.
export function horrorBridgeGapCrossed(x: number, agiXp: number, agiXp0: number): boolean {
    return x >= 2598 && agiXp > agiXp0;
}

// quest_horror.rs2:24-26: entering horror_lighthouse_doorway runs p_teleport(2445,4595) -> p_delay(0) ->
// p_teleport(2445,4596). Waiting for z >= 4596 avoids clicking STAIRS_BASE on the delayed=true 2445,4595 tick.
export function horrorDoorEntered(z: number): boolean {
    return z >= 4596;
}

/** Whether the torch has its tar. The journal does not show it, so a login can bring new tar to a tarred torch. */
export function horrorTorchTarred(holdsTar: boolean, messages: readonly { tick: number; text: string }[], since: number): boolean {
    return !holdsTar || messages.some((m) => m.tick >= since && /already put tar on the torch/i.test(m.text));
}
