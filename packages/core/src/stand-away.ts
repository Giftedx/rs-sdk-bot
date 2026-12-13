// The stand tile for an action that an NPC near the player refuses, such as Sir Vyvin's cupboard: the server checks
// npc_find(coord, <npc>, 1, 0), a Chebyshev distance of 1 from the player's own tile (engine NpcIterator DISTANCE).
export type Tile = { x: number; z: number };
export type StandChoice = { kind: 'act'; tile: Tile } | { kind: 'wait'; tile: Tile };

export const chebyshev = (a: Tile, b: Tile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;

// stands: the tiles the action works from. room: the tiles the player can walk to, used only when no stand tile is
// clear. Order: a clear stand tile nearest the player (the player's own tile first); else the room tile farthest
// from the NPC (ties to the tile nearest the player), where the player waits for the NPC to move.
export function chooseStandAway(stands: readonly Tile[], npc: Tile | null | undefined, player: Tile, room: readonly Tile[] = [], gap = 2): StandChoice | null {
    const byPlayer = (a: Tile, b: Tile) => chebyshev(a, player) - chebyshev(b, player);
    const clear = stands.filter(t => !npc || chebyshev(t, npc) >= gap).sort(byPlayer);
    if (clear.length) return { kind: 'act', tile: clear[0]! };
    const free = [...room, player].filter(t => !npc || !same(t, npc));
    if (!free.length || !npc) return null;
    free.sort((a, b) => chebyshev(b, npc) - chebyshev(a, npc) || byPlayer(a, b));
    return { kind: 'wait', tile: free[0]! };
}
