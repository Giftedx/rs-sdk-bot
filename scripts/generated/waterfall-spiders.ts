// The way through the hall of Waterfall Quest between the shadow spiders. A spider takes half the prayer points with each attack and
// takes a player as its target only from one tile away (server all.npc: shadow_spider huntrange=1), so a run whose ticks end two tiles
// or more from each spider costs no point.
import { canStepLocal, type FlagsAt } from '../../packages/core/src/reach';

type Spot = { x: number; z: number };
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** The price of a tick that ends so many tiles from a spider, in ticks of the walk. An attack costs half of an altar trip or so. */
const NEAR_COST = [30, 30, 6, 1];
/** A spider walks now and then, so its tile says less about each later tick. */
const FADE = 0.88;

/**
 * The tile where the next tick should end: a step, two steps, or the own tile to let a spider pass. `flags` has scene tiles, `base` is the
 * world tile of scene tile 0,0. Undefined when no way leads to the goal in `maxTicks`.
 */
export function quietStep(flags: FlagsAt, base: Spot, from: Spot, goal: Spot, spiders: readonly Spot[], maxTicks = 34): Spot | undefined {
    const key = (x: number, z: number) => x * 16384 + z;
    const price = (x: number, z: number, tick: number): number => {
        let cost = 0;
        for (const s of spiders) cost += NEAR_COST[Math.max(Math.abs(s.x - x), Math.abs(s.z - z))] ?? 0;
        return cost * FADE ** (tick - 1);
    };
    // One layer for each tick: the cheapest way to stand on a tile at its end.
    let layer = new Map<number, { x: number; z: number; cost: number; first?: Spot }>([[key(from.x, from.z), { ...from, cost: 0 }]]);
    let best: { cost: number; first?: Spot } | undefined;
    for (let tick = 1; tick <= maxTicks; tick++) {
        const next = new Map<number, { x: number; z: number; cost: number; first?: Spot }>();
        for (const at of layer.values()) {
            if (best && at.cost >= best.cost) continue;
            const ends = new Map<number, Spot>([[key(at.x, at.z), { x: at.x, z: at.z }]]);
            for (let step = 0; step < 2; step++) for (const e of [...ends.values()]) for (const [dx, dz] of DIRS) {
                const k = key(e.x + dx, e.z + dz);
                if (!ends.has(k) && canStepLocal(flags, e.x - base.x, e.z - base.z, dx, dz)) ends.set(k, { x: e.x + dx, z: e.z + dz });
            }
            for (const [k, e] of ends) {
                const cost = at.cost + 1 + price(e.x, e.z, tick), old = next.get(k);
                if (!old || cost < old.cost) next.set(k, { ...e, cost, first: at.first ?? e });
            }
        }
        const done = next.get(key(goal.x, goal.z));
        if (done && (!best || done.cost < best.cost)) best = done;
        layer = next;
    }
    return best?.first;
}
