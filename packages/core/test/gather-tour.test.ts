import { expect, test } from 'bun:test';
import { gatherItems } from '../src/gather';
import { gatherKeepsOrder, gatherTourTiles, planGatherTour, rankSourcesForTour, tourCostToGo } from '../src/gather/execute';
import type { Gather, Tile } from '../src/gather/sources';
import type { Session } from '../src/inprocess';

const t = (x: number, z: number, level = 0): Tile => ({ x, z, level });
const near = (a: Tile, b: Tile, r: number) => a.level === b.level && Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= r;

test("Doric's ores: one mine near the quest start for clay, copper and iron", () => {
    // Al Kharid bank to Doric's house: Rimmington has all three ores; the nearest clay (Varrock south-west) does not.
    const gathers: Gather[] = [{ id: 434, count: 6, how: 'mine' }, { id: 436, count: 4, how: 'mine' }, { id: 440, count: 2, how: 'mine' }];
    const start = t(3269, 3167), doric = t(2949, 3449);
    const sets = gathers.map(g => gatherTourTiles(g, [start, doric]));
    const tour = planGatherTour(gathers, sets, start, doric);
    expect(tour.order).toEqual([0, 1, 2]);
    let at = start;
    const picks: Tile[] = [];
    for (let i = 0; i < 3; i++) {
        const first = rankSourcesForTour(sets[i]!, [], at, tourCostToGo(sets.slice(i + 1), doric))[0]!;
        picks.push(first);
        at = first;
    }
    // Clay and copper at Rimmington; the iron at Rimmington or at the Falador west mine on the way to Doric.
    expect(near(picks[0]!, t(2986, 3239), 2)).toBe(true);
    expect(near(picks[1]!, t(2977, 3246), 3)).toBe(true);
    // The live run: Varrock south-west clay, Varrock south-east copper and iron, then Doric (plan-03 log:20, 32, 39, 52).
    const live = [t(3179, 3371), t(3282, 3367), t(3285, 3368)];
    const cost = (route: Tile[]) => route.reduce((n, p, i) => n + Math.max(Math.abs(p.x - (i ? route[i - 1]!.x : start.x)), Math.abs(p.z - (i ? route[i - 1]!.z : start.z))), 0) + Math.max(Math.abs(route.at(-1)!.x - doric.x), Math.abs(route.at(-1)!.z - doric.z));
    expect(cost(live)).toBe(646);
    expect(cost(picks)).toBeLessThan(500);
});

test('a gather source is ranked by the walk on to the destination: the onion at Rellekka, not Lumbridge', () => {
    // Viking gathers: a beer at Barbarian Village, then an onion; the quest starts in Rellekka.
    const gathers: Gather[] = [{ id: 1917, count: 1, how: 'spawn' }, { id: 1957, count: 1, how: 'pick' }];
    const start = t(2807, 3441), rellekka = t(2659, 3665);
    const onions = gatherTourTiles(gathers[1]!, [start, rellekka])!;
    expect(onions.some(o => near(o, t(2677, 3655), 10))).toBe(true);
    const sets = [[t(3077, 3439)], onions];
    const tour = planGatherTour(gathers, sets, start, rellekka);
    expect(tour.order).toEqual([0, 1]);
    const beer = sets[0]![0]!;
    const onion = rankSourcesForTour(onions, [], beer, tourCostToGo([], rellekka))[0]!;
    expect(near(onion, rellekka, 20)).toBe(true);
    // Without the destination the nearest onion from the beer stands first (Lumbridge or Draynor side).
    const nearest = rankSourcesForTour(onions, [], beer, () => 0)[0]!;
    expect(near(nearest, rellekka, 100)).toBe(false);
});

test("Horror from the Deep's gathers: one tour that ends at the Lighthouse and keeps each recipe after its inputs", () => {
    const gathers: Gather[] = [
        { id: 960, count: 2, how: 'spawn' }, { id: 1939, count: 1, how: 'spawn' }, { id: 1783, count: 1, how: 'spawn' },
        { id: 401, count: 1, how: 'spawn' }, { id: 1781, count: 1, how: 'use' }, { id: 1775, count: 1, how: 'use' },
    ];
    // The sources the live run used (plan-45 log:108-142).
    const sets = [[t(2556, 3573)], [t(3164, 3169)], [t(2461, 3178)], [t(2975, 3013)], [t(2970, 3209)], [t(2975, 3368)]];
    const start = t(3254, 3420), lighthouse = t(2506, 3633);
    const tour = planGatherTour(gathers, sets, start, lighthouse);
    const pos = (id: number) => tour.order.findIndex(i => gathers[i]!.id === id);
    expect(pos(401)).toBeLessThan(pos(1781));
    expect(pos(1781)).toBeLessThan(pos(1775));
    expect(pos(1783)).toBeLessThan(pos(1775));
    expect(pos(960)).toBe(5);
    expect(tour.cost).toBeLessThan(tour.planCost - 500);
});

test('pairs that keep their plan order', () => {
    expect(gatherKeepsOrder({ id: 434, count: 6, how: 'mine' }, { id: 440, count: 2, how: 'mine' })).toBe(true);
    expect(gatherKeepsOrder({ id: 1957, count: 1, how: 'pick' }, { id: 1957, count: 2, how: 'pick' })).toBe(true);
    expect(gatherKeepsOrder({ id: 1957, count: 2, how: 'pick' }, { id: 1765, count: 1, how: 'npc' })).toBe(true);
    expect(gatherKeepsOrder({ id: 1511, count: 2, how: 'spawn' }, { id: 592, count: 2, how: 'burn' })).toBe(true);
    expect(gatherKeepsOrder({ id: 960, count: 2, how: 'spawn' }, { id: 1939, count: 1, how: 'spawn' })).toBe(false);
});

test('with no destination and one gather the nearest-first order stands', () => {
    const src = [t(10, 10), t(50, 50)];
    expect(rankSourcesForTour(src, [], t(0, 0), null)).toEqual(src);
    expect(planGatherTour([{ id: 1, count: 1, how: 'spawn' }], [src], t(0, 0)).order).toEqual([0]);
});

// Ashes: two fires lit before the wait, so the two burns overlap. Each fire catches 4 ticks after the logs drop, pushes
// the player one tile west, burns 100 ticks and leaves ashes on its tile.
function fireSession(logCount = 2, catchDelays: number[] = []) {
    let tick = 0, logs = logCount, ashesHeld = 0, px = 3243;
    const fires: { x: number; lit: number; catchAt: number }[] = [];
    // A new log dropped while the last one still strikes stops that strike: its fire never catches.
    const ground: { id: number; x: number; z: number; level: number }[] = [];
    const lights: number[] = [];
    const state = () => ({
        player: { worldX: px, worldZ: 3397, level: 0 },
        inventory: [{ id: 590, count: 1, slot: 0 }, ...Array.from({ length: logs }, (_, i) => ({ id: 1511, count: 1, slot: 1 + i })), ...(ashesHeld ? [{ id: 592, count: ashesHeld, slot: 5 }] : [])],
        nearbyLocs: fires.filter(f => tick >= f.catchAt && tick < f.catchAt + 100).map(f => ({ id: 2732, name: 'Fire', x: f.x, z: 3397, level: 0, distance: Math.abs(f.x - px) })),
        groundItems: ground.map(g => ({ ...g, distance: Math.abs(g.x - px) })),
    });
    const session = {
        sdk: { getState: state, getEquipment: () => [] },
        tick: () => tick,
        onTick: (fn: () => void) => {
            const timer = setInterval(() => {
                tick++;
                for (const f of fires) {
                    if (tick === f.catchAt) px--;
                    if (tick === f.catchAt + 100) ground.push({ id: 592, x: f.x, z: 3397, level: 0 });
                }
                fn();
            }, 0);
            return () => clearInterval(timer);
        },
        direct: async (a: any) => {
            if (a.type === 'useItemOnItem' && logs > 0) {
                for (const f of fires) if (tick < f.catchAt) f.catchAt = Infinity;
                logs--; fires.push({ x: px, lit: tick, catchAt: tick + (catchDelays[lights.length] ?? 4) }); lights.push(tick);
            }
            return { success: true };
        },
        bot: {
            pickupItem: async (item: any) => {
                const i = ground.findIndex(g => g.x === item.x);
                if (i >= 0) { ground.splice(i, 1); ashesHeld++; }
                return { success: true };
            },
        },
    } as unknown as Session;
    return { session, lights, ticks: () => tick, held: () => ashesHeld };
}

test('a two-ashes burn lights both fires before it waits for the ashes', async () => {
    const f = fireSession();
    const why = await gatherItems(f.session, {} as Parameters<typeof gatherItems>[1], [{ id: 592, count: 2, how: 'burn' }], async () => ({ ok: true }));
    expect(why).toBeNull();
    expect(f.held()).toBe(2);
    expect(f.lights.length).toBe(2);
    expect(f.lights[1]!).toBeLessThan(20);
    expect(f.ticks()).toBeLessThan(140);
});

test('a fire beside the last log does not count as that log catching: three ashes light three fires', async () => {
    // The second log strikes 20 ticks; the first fire stands on the next tile east all that time.
    const f = fireSession(3, [4, 20, 4]);
    const why = await gatherItems(f.session, {} as Parameters<typeof gatherItems>[1], [{ id: 592, count: 3, how: 'burn' }], async () => ({ ok: true }));
    expect(why).toBeNull();
    expect(f.held()).toBe(3);
    expect(f.lights.length).toBe(3);
    expect(f.lights[2]! - f.lights[1]!).toBeGreaterThanOrEqual(20);
});
