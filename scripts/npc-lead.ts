// How a player leads an npc through a narrow door. An npc in follow mode has no path finder (Npc.playerFollowMode): each tick it takes one
// step at a tile beside the player, first aslant, then along x, then along z (PathingEntity.validateAndAdvanceStep), and a wall in
// front of all three stops it. So the place of the leader decides if the npc comes in. This search finds the next tile of the leader.
import { canTravel, CollisionType, findNaivePath } from '../vendor/rs-sdk/server/vendor/rsmod-pathfinder';

export interface Tile { x: number; z: number }
/** True for a step of one tile that no wall stops. */
export type CanStep = (from: Tile, dx: number, dz: number) => boolean;
const key = (t: Tile) => t.x * 16384 + t.z;

/** The walls of the map, with one more wall on the west side of `shutWest` (an open curtain stands there), and with occupied tiles. */
export function stepMap(shutWest: Tile | undefined, occupied: readonly Tile[] = []): CanStep {
    const full = new Set(occupied.map(key));
    return (from, dx, dz) => {
        const to = { x: from.x + dx, z: from.z + dz };
        if (full.has(key(to))) return false;
        if (shutWest && dx !== 0) {
            const east = dx > 0 ? to : from, west = dx > 0 ? from : to;
            if (east.x === shutWest.x && (east.z === shutWest.z || west.z === shutWest.z)) return false;
        }
        return canTravel(0, from.x, from.z, dx, dz, 1, 0, CollisionType.NORMAL);
    };
}

/** The tile of the npc one tick later, while its leader stands on `leader`. */
export function followStep(npc: Tile, leader: Tile, can: CanStep): Tile {
    const way = findNaivePath(0, npc.x, npc.z, leader.x, leader.z, 1, 1, 1, 1, 0, CollisionType.NORMAL)[0];
    if (way === undefined) return npc;
    const dx = Math.sign(((way >> 14) & 0x3fff) - npc.x), dz = Math.sign((way & 0x3fff) - npc.z);
    if (dx && dz && can(npc, dx, dz)) return { x: npc.x + dx, z: npc.z + dz };
    if (dx && can(npc, dx, 0)) return { x: npc.x + dx, z: npc.z };
    if (dz && can(npc, 0, dz)) return { x: npc.x, z: npc.z + dz };
    return npc;
}

/** The tiles that a running player reaches in one tick. */
function reach(from: Tile, can: CanStep): Tile[] {
    const seen = new Map([[key(from), from]]);
    let edge = [from];
    for (let i = 0; i < 2; i++) {
        const next: Tile[] = [];
        for (const t of edge) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const to = { x: t.x + dx, z: t.z + dz };
            if ((dx || dz) && !seen.has(key(to)) && can(t, dx, dz)) { seen.set(key(to), to); next.push(to); }
        }
        edge = next;
    }
    return [...seen.values()];
}

/** The next tile of the leader on the shortest way that brings the npc to `goal`, and the ticks until then. */
export function leadStep(npc: Tile, leader: Tile, goal: (npc: Tile, leader: Tile) => boolean, canNpc: CanStep, canLead: CanStep, depth = 14): { to: Tile; ticks: number } | undefined {
    type Node = { npc: Tile; leader: Tile; first?: Tile };
    const id = (n: Node) => `${key(n.npc)},${key(n.leader)}`;
    let edge: Node[] = [{ npc, leader }];
    const seen = new Set([id(edge[0]!)]);
    for (let ticks = 1; ticks <= depth; ticks++) {
        const next: Node[] = [];
        for (const n of edge) {
            const at = followStep(n.npc, n.leader, canNpc);
            for (const to of reach(n.leader, canLead)) {
                if (goal(at, to)) return { to: n.first ?? to, ticks };
                const m: Node = { npc: at, leader: to, first: n.first ?? to };
                if (!seen.has(id(m))) { seen.add(id(m)); next.push(m); }
            }
        }
        edge = next;
    }
    return undefined;
}

/** Where a player stands after a click on the npc at `target`, and the steps to there: the first tile beside it that the search of the client finds. */
export function clickTile(from: Tile, target: Tile, can: CanStep, limit = 4): { to: Tile; steps: number } | undefined {
    const seen = new Set([key(from)]), queue = [{ to: from, steps: 0 }];
    for (let i = 0; i < queue.length; i++) {
        const c = queue[i]!;
        if (Math.abs(c.to.x - target.x) + Math.abs(c.to.z - target.z) === 1) return c;
        if (c.steps >= limit) continue;
        for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
            const to = { x: c.to.x + dx, z: c.to.z + dz };
            if (seen.has(key(to)) || !can(c.to, dx, dz)) continue;
            seen.add(key(to));
            queue.push({ to, steps: c.steps + 1 });
        }
    }
    return undefined;
}

/** The steps of a walker from each tile within `radius` to `goal`. */
export function stepsFrom(goal: Tile, can: CanStep, radius: number): (t: Tile) => number {
    const steps = new Map([[key(goal), 0]]), queue = [goal];
    for (let i = 0; i < queue.length; i++) {
        const c = queue[i]!, n = steps.get(key(c))! + 1;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const t = { x: c.x + dx, z: c.z + dz };
            // The step goes from `t` to `c`.
            if (!dx && !dz || Math.max(Math.abs(t.x - goal.x), Math.abs(t.z - goal.z)) > radius || steps.has(key(t)) || !can(t, -dx, -dz)) continue;
            steps.set(key(t), n);
            queue.push(t);
        }
    }
    return t => steps.get(key(t)) ?? Infinity;
}
