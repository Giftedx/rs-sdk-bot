// The way through the hall of Waterfall Quest between the shadow spiders. A spider takes half the prayer points with each attack and
// takes a player as its target only from one tile away (server all.npc: shadow_spider huntrange=1), so a run whose ticks end two tiles
// or more from each spider costs no point. The spiders walk nearly all the time: with a chance of 1 in 8 a tick each takes a new tile
// within 10 tiles of its place and walks there in a straight line (server Npc.ts wander). So the search asks where each spider can be at
// the end of each tick to come, not where it stands now.
import { canStepLocal, type FlagsAt } from '../../packages/core/src/reach';

type Spot = { x: number; z: number };
/** A spider and its last step, 0,0 when it stood still. */
export type Spider = Spot & { dx: number; dz: number };
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** The five spiders have their places round this tile (server maps/m40_154.jm2). */
const PLACE = { x: 2576, z: 9876 }, WANDER = 10, NEW_TILE = 1 / 8;
const SAMPLES = 160;

/** The chance that a spider ends each of the next ticks one tile or less from a tile: `[tick - 1].get(key)`. */
function forecast(open: (x: number, z: number, dx: number, dz: number) => boolean, key: (x: number, z: number) => number, spiders: readonly Spider[], ticks: number): Map<number, number>[] {
    // A fixed row of numbers, so the same hall gives the same way.
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const near = Array.from({ length: ticks }, () => new Map<number, number>());
    const place = () => ({ x: PLACE.x + Math.round(random() * 2 * WANDER - WANDER), z: PLACE.z + Math.round(random() * 2 * WANDER - WANDER) });
    for (const spider of spiders) for (let n = 0; n < SAMPLES; n++) {
        let { x, z } = spider, to = { x, z };
        if (spider.dx || spider.dz) for (let i = 0; i < 20; i++) {
            to = place();
            if (Math.sign(to.x - x) === spider.dx && Math.sign(to.z - z) === spider.dz) break;
        }
        for (const tick of near) {
            if (random() < NEW_TILE) to = place();
            const dx = Math.sign(to.x - x), dz = Math.sign(to.z - z);
            if (dx && dz && open(x, z, dx, dz)) { x += dx; z += dz; }
            else if (dx && open(x, z, dx, 0)) x += dx;
            else if (dz && open(x, z, 0, dz)) z += dz;
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = key(x + i, z + j); tick.set(k, (tick.get(k) ?? 0) + 1 / SAMPLES); }
        }
    }
    return near;
}

/**
 * The tile where the next tick should end: a step, two steps, or the own tile to let a spider pass. `flags` has scene tiles, `base` is the
 * world tile of scene tile 0,0, `price` is the price of one attack in ticks, and no spider attacks at the end of the
 * next `shield` ticks. Undefined when no way leads to the goal in `maxTicks`.
 */
export function quietStep(flags: FlagsAt, base: Spot, from: Spot, goal: Spot, spiders: readonly Spider[], opts: QuietOptions = {}): Spot | undefined {
    return quietWay(flags, base, from, goal, spiders, opts)?.first;
}

type QuietOptions = { price?: number; shield?: number; maxTicks?: number };

/** The same search with the ticks of its way and the attacks to expect on it, to choose the moment of the start. */
export function quietWay(flags: FlagsAt, base: Spot, from: Spot, goal: Spot, spiders: readonly Spider[], { price = 20, shield = 0, maxTicks = 34 }: QuietOptions = {}): { first?: Spot; ticks: number; attacks: number } | undefined {
    const key = (x: number, z: number) => x * 16384 + z;
    const steps = new Map<number, boolean>();
    const open = (x: number, z: number, dx: number, dz: number): boolean => {
        const k = key(x, z) * 9 + (dx + 1) * 3 + dz + 1;
        let ok = steps.get(k);
        if (ok === undefined) steps.set(k, ok = canStepLocal(flags, x - base.x, z - base.z, dx, dz));
        return ok;
    };
    const near = forecast(open, key, spiders, maxTicks);
    const ways = new Map<number, Spot[]>();
    const ends = (x: number, z: number): Spot[] => {
        const k = key(x, z), old = ways.get(k);
        if (old) return old;
        const seen = new Map<number, Spot>([[k, { x, z }]]);
        for (let step = 0; step < 2; step++) for (const e of [...seen.values()]) for (const [dx, dz] of DIRS)
            if (!seen.has(key(e.x + dx, e.z + dz)) && open(e.x, e.z, dx, dz)) seen.set(key(e.x + dx, e.z + dz), { x: e.x + dx, z: e.z + dz });
        ways.set(k, [...seen.values()]);
        return ways.get(k)!;
    };
    // One layer for each tick: the cheapest way to stand on a tile at its end.
    let layer = new Map<number, { x: number; z: number; cost: number; first?: Spot }>([[key(from.x, from.z), { ...from, cost: 0 }]]);
    let best: { cost: number; ticks: number; first?: Spot } | undefined;
    for (let tick = 1; tick <= maxTicks; tick++) {
        const next = new Map<number, { x: number; z: number; cost: number; first?: Spot }>();
        for (const at of layer.values()) {
            if (best && at.cost >= best.cost) continue;
            for (const e of ends(at.x, at.z)) {
                const k = key(e.x, e.z), cost = at.cost + 1 + (tick > shield ? price * (near[tick - 1]!.get(k) ?? 0) : 0), old = next.get(k);
                if (!old || cost < old.cost) next.set(k, { ...e, cost, first: at.first ?? e });
            }
        }
        const done = next.get(key(goal.x, goal.z));
        if (done && (!best || done.cost < best.cost)) best = { cost: done.cost, first: done.first, ticks: tick };
        layer = next;
    }
    return best && { first: best.first, ticks: best.ticks, attacks: (best.cost - best.ticks) / price };
}
