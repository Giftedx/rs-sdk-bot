// Walks a weak account past monsters that attack on sight. Such a monster hunts a small square round its south-west tile
// (HuntIterator in ScriptIterators.ts, `huntrange` of the npc) and takes one step a tick, so an account that reads their
// tiles each tick and runs round the squares is not hunted. A tribesman's poison takes 11 of 17 Hitpoints.
import type { CanStep, KiteTile } from './kite';

export interface QuietFoe extends KiteTile { /** huntrange of the npc. */ range: number }

/** The danger of a tile: its distance to the hunted square of a monster that can step meanwhile. */
export function quietDanger(tile: KiteTile, foes: readonly QuietFoe[]): number {
    let worst = 0;
    for (const f of foes) {
        const past = Math.max(Math.abs(tile.x - f.x), Math.abs(tile.z - f.z)) - f.range;
        worst = Math.max(worst, past <= 0 ? 40 : past === 1 ? 20 : past === 2 ? 4 : 0);
    }
    return worst;
}

/** A tile that a monster hunts now or after its next step. */
export const quietUnsafe = (tile: KiteTile, foes: readonly QuietFoe[]): boolean => quietDanger(tile, foes) >= 20;

const STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** The cheapest way from `me` to within `tol` of `goal`, without `me`: one a step plus the danger of its tile. */
export function quietPath(o: { me: KiteTile; goal: KiteTile; tol: number; foes: readonly QuietFoe[]; canStep: CanStep }): KiteTile[] | null {
    type Node = KiteTile & { cost: number; from: Node | null };
    const key = (x: number, z: number) => x * 16384 + z;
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
            const x = n.x + dx, z = n.z + dz, to = cost + 1 + quietDanger({ x, z }, o.foes), k = key(x, z);
            if (to >= (best.get(k) ?? Infinity)) continue;
            best.set(k, to);
            (queue[to] ??= []).push({ x, z, cost: to, from: n });
        }
    }
    return null;
}

/** The steps that the account looks ahead: a monster in the way there holds the walk, or shortens the click. */
const LOOK_STEPS = 6;
/** A click with no monster near: far enough that a late click costs no tick. */
const FAR_STEPS = 10;

/** The next click of the walk, or null to stand and let the monster pass. */
export function quietClick(me: KiteTile, path: readonly KiteTile[], foes: readonly QuietFoe[], mayHold: boolean): KiteTile | null {
    const near = path.slice(0, LOOK_STEPS);
    if (mayHold && !quietUnsafe(me, foes) && near.some(t => quietUnsafe(t, foes))) return null;
    // The client finds its own way to a far tile, so beside a monster the click goes only two steps on.
    const calm = foes.every(f => Math.max(Math.abs(me.x - f.x), Math.abs(me.z - f.z)) > f.range + 10);
    return path[Math.min(path.length, calm ? FAR_STEPS : 2) - 1] ?? null;
}
