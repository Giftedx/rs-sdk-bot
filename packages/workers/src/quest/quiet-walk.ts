// Walks a weak account past monsters that attack on sight. Such a monster hunts a small square round its south-west tile
// (HuntIterator in ScriptIterators.ts, `huntrange` of the npc) and takes one step a tick, so an account that reads their
// tiles each tick and runs round the squares is not hunted. A tribesman's poison takes 11 of 17 Hitpoints.
import type { CanStep, KiteTile } from './kite';

export interface QuietFoe extends KiteTile { /** huntrange of the npc. */ range: number }
export type Danger = (tile: KiteTile) => number;

const STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
const key = (x: number, z: number) => x * 16384 + z;

/** The cost of a tile by its steps past the hunted square: inside it, beside it, and the two tiles after that. */
const DANGER = [80, 30, 10, 3] as const;
/** A tile that a monster hunts now, and one that it hunts after its next step. */
const HUNTED = DANGER[0], NEXT = DANGER[1];

/** The danger of each tile by the steps that a monster walks to it: one behind a wall does not count. */
export function quietDanger(foes: readonly QuietFoe[], canStep: CanStep): Danger {
    const cost = new Map<number, number>();
    for (const f of foes) {
        const seen = new Set([key(f.x, f.z)]);
        let edge: KiteTile[] = [f];
        for (let n = 0; edge.length && n < f.range + DANGER.length; n++) {
            const at = DANGER[Math.max(0, n - f.range)]!, next: KiteTile[] = [];
            for (const t of edge) {
                const k = key(t.x, t.z);
                cost.set(k, Math.max(cost.get(k) ?? 0, at));
                for (const [dx, dz] of STEPS) {
                    const to = key(t.x + dx, t.z + dz);
                    if (seen.has(to) || !canStep(t.x, t.z, dx, dz)) continue;
                    seen.add(to);
                    next.push({ x: t.x + dx, z: t.z + dz });
                }
            }
            edge = next;
        }
    }
    return tile => cost.get(key(tile.x, tile.z)) ?? 0;
}

/** Whether a monster hunts the tile now or after its next step. */
export const quietUnsafe = (tile: KiteTile, danger: Danger): boolean => danger(tile) >= NEXT;

/** The cheapest way from `me` to within `tol` of `goal`, without `me`: one a step plus the danger of its tile. */
export function quietPath(o: { me: KiteTile; goal: KiteTile; tol: number; danger: Danger; canStep: CanStep }): KiteTile[] | null {
    type Node = KiteTile & { cost: number; from: Node | null };
    const best = new Map<number, number>([[key(o.me.x, o.me.z), 0]]);
    // The costs are whole numbers, so a list for each cost is the queue.
    const queue: Node[][] = [[{ ...o.me, cost: 0, from: null }]];
    for (let cost = 0; cost < queue.length; cost++) for (const n of queue[cost] ?? []) {
        if (best.get(key(n.x, n.z))! < cost) continue;
        if (Math.max(Math.abs(n.x - o.goal.x), Math.abs(n.z - o.goal.z)) <= o.tol) {
            const way: KiteTile[] = [];
            for (let at: Node = n; at.from; at = at.from) way.push({ x: at.x, z: at.z });
            return way.reverse();
        }
        for (const [dx, dz] of STEPS) {
            if (!o.canStep(n.x, n.z, dx, dz)) continue;
            const x = n.x + dx, z = n.z + dz, to = cost + 1 + o.danger({ x, z }), k = key(x, z);
            if (to >= (best.get(k) ?? Infinity)) continue;
            best.set(k, to);
            (queue[to] ??= []).push({ x, z, cost: to, from: n });
        }
    }
    return null;
}

/** The steps that the account looks ahead: a hunted tile there holds the walk. */
const LOOK_STEPS = 4;
/** A click with no monster near: far enough that a late click costs no tick. */
const FAR_STEPS = 10;

/**
 * The next click of the walk, or null to stand and let the monster pass. A longer look ahead costs ticks and saves no hit
 * (a simulation of 500 ways through the jogre cave): the monster comes to the account that waits.
 */
export function quietClick(o: { me: KiteTile; path: readonly KiteTile[]; foes: readonly QuietFoe[]; danger: Danger; mayHold: boolean }): KiteTile | null {
    const { me, path, danger } = o;
    if (o.mayHold && !quietUnsafe(me, danger) && path.slice(0, LOOK_STEPS).some(t => danger(t) >= HUNTED)) return null;
    // The client finds its own way to a far tile, so beside a monster the click goes only two steps on.
    const calm = o.foes.every(f => Math.max(Math.abs(me.x - f.x), Math.abs(me.z - f.z)) > f.range + 10);
    return path[Math.min(path.length, calm ? FAR_STEPS : 2) - 1] ?? null;
}
