// Quest rules that refuse an op, or catch the player, while an NPC stands near. The quest workers use them to wait,
// and the row measure (tools/ironman-row-measure.ts ruleWaits) uses them to class those waits as game-rule waits.
// Server truth: vendor/rs-sdk/server/content/scripts/quests/. Distances are square (|dx| and |dz|), as in the engine's
// npc and hunt iterators.

export interface Tile { x: number; z: number }

const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// The Knight's Sword: Sir Vyvin's cupboard on level 2 (vyvincupboardshut 2271 at 2984,3336). Its search refuses while
// Sir Vyvin stands within 1 tile of the player (quest_squire.rs2:212 npc_find(coord, sir_vyvin, 1, 0)). The cupboard
// is 2x1 at angle 1 with forceapproach=east, so only these two tiles south of it reach it.
export const VYVIN_NAME = 'Sir Vyvin';
export const VYVIN_CUPBOARD_STANDS: readonly Tile[] = [{ x: 2984, z: 3335 }, { x: 2985, z: 3335 }];

/** True when Sir Vyvin at `v` refuses the cupboard search from both stand tiles. */
export function vyvinBlocksCupboard(v: Tile): boolean {
    return VYVIN_CUPBOARD_STANDS.every(t => cheb(t, v) <= 1);
}

/** True for a level-2 tile in Sir Vyvin's room (behind the door loc_1530 at 2982,3337). */
export function inVyvinRoom(t: Tile, level: number): boolean {
    return level === 2 && t.x >= 2981 && t.x <= 2985 && t.z >= 3334 && t.z <= 3336;
}

// Witch's House: Nora T. Hagg walks her row z 3463 from x 2904 to 2930, 1 tile a tick, and her timer runs each tick
// (timer=1). Her check (witch.rs2:1-8) catches a player within 3 tiles who is not on her row, in line of sight, and with
// no hedge on the tile toward her row (a hedge or hedge corner for a player north of her, a hedge only for a player
// south of her). Hedge tiles from maps/m45_54.jm2. Line of sight is not modelled: these tiles count as caught.
export const WITCH_NAME = 'Nora T. Hagg';
export const WITCH_ROW = 3463;
export const WITCH_X0 = 2904;
export const WITCH_X1 = 2930;
export const WITCH_COVER_S: ReadonlySet<string> = new Set([2903, 2907, 2908, 2909, 2915, 2916, 2917, 2923, 2924, 2925, 2929, 2930, 2931].map(x => `${x},3461`));
export const WITCH_COVER_N: ReadonlySet<string> = new Set([2902, 2903, 2904, 2905, 2906, 2907, 2908, 2909, 2911, 2912, 2913, 2914, 2919, 2920, 2921, 2926, 2927, 2928, 2932].map(x => `${x},3465`));

/** True when the witch at x `wx` on her row catches a player on tile `t`. */
export function witchCatches(t: Tile, wx: number): boolean {
    if (Math.max(Math.abs(t.x - wx), Math.abs(t.z - WITCH_ROW)) > 3 || t.z === WITCH_ROW) return false;
    return !(t.z > WITCH_ROW ? WITCH_COVER_N.has(`${t.x},${t.z - 1}`) : WITCH_COVER_S.has(`${t.x},${t.z + 1}`));
}

/** True when no witch position on her row catches a player on `t`. */
export function witchHidden(t: Tile): boolean {
    for (let wx = WITCH_X0; wx <= WITCH_X1; wx++) if (witchCatches(t, wx)) return false;
    return true;
}

/** True for a level-0 tile of the witch's garden and the corridors round her pen. */
export function inWitchGarden(t: Tile, level: number): boolean {
    return level === 0 && t.x >= 2900 && t.x <= 2934 && t.z >= 3459 && t.z <= 3467;
}
