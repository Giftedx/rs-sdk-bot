import { expect, test } from 'bun:test';
import { gatherItems, gatherTourTiles, killSpawns, killTourOrder, rankSourcesForTour, ranksByTour, stopCredit, tourCost, tourCostToGo, type Gather, type GatherTile as Tile } from '../src/gather';
import type { Session } from '../src/inprocess';

const t = (x: number, z: number, level = 0): Tile => ({ x, z, level });
const near = (a: Tile, b: Tile, r: number) => a.level === b.level && Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= r;

test("Doric's ores: one mine near the quest start for clay, copper and iron", () => {
    // Al Kharid bank to Doric's house: Rimmington has all three ores; the nearest clay (Varrock south-west) does not.
    const gathers: Gather[] = [{ id: 434, count: 6, how: 'mine' }, { id: 436, count: 4, how: 'mine' }, { id: 440, count: 2, how: 'mine' }];
    const start = t(3269, 3167), doric = t(2949, 3449);
    const sets = gathers.map(g => gatherTourTiles(g, [start, doric]));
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
    const beer = sets[0]![0]!;
    const onion = rankSourcesForTour(onions, [], beer, tourCostToGo([], rellekka))[0]!;
    expect(near(onion, rellekka, 20)).toBe(true);
    // Without the destination the nearest onion from the beer stands first (Lumbridge or Draynor side).
    const nearest = rankSourcesForTour(onions, [], beer, () => 0)[0]!;
    expect(near(nearest, rellekka, 100)).toBe(false);
});

test("The Knight's Sword fills its bucket at the palace kitchen, where it takes the pie dish", () => {
    const store = t(2953, 3388), reldo = t(3211, 3470);
    const water: Gather = { id: 1929, count: 1, how: 'use' }, dish: Gather = { id: 2313, count: 1, how: 'spawn' };
    const waters = gatherTourTiles(water, [store, reldo])!, rest = [gatherTourTiles(dish, [store, reldo])];
    const toGo = tourCostToGo(rest, reldo);
    // The straight line favours the pump in south-east Falador: a 474-tile walk against 331.
    expect(rankSourcesForTour(waters, [], store, toGo)[0]).toEqual(t(3038, 3353));
    expect(rankSourcesForTour(waters, [], store, toGo, stopCredit(rest))[0]).toEqual(t(3224, 3494));
});

test('a ground spawn with a later gather keeps the nearest first; a table source and the last gather look ahead', () => {
    // Horror from the Deep's gathers (plan-45 log:97): every spawn but the last placed one keeps the nearest first, so
    // no Chebyshev pick sends the bot to Morytania's swamp tar, which has no route.
    const horror: Gather[] = [
        { id: 960, count: 2, how: 'spawn' }, { id: 1939, count: 1, how: 'spawn' }, { id: 1783, count: 1, how: 'spawn' },
        { id: 401, count: 1, how: 'spawn' }, { id: 1781, count: 1, how: 'use' }, { id: 1775, count: 1, how: 'use' },
    ];
    const lighthouse = t(2506, 3633);
    expect(horror.map((_, i) => ranksByTour(horror, i, lighthouse))).toEqual([false, false, false, false, true, true]);
    const viking: Gather[] = [{ id: 1917, count: 1, how: 'spawn' }, { id: 1957, count: 1, how: 'pick' }];
    expect(viking.map((_, i) => ranksByTour(viking, i, t(2659, 3665)))).toEqual([false, true]);
    expect(ranksByTour([{ id: 1917, count: 1, how: 'spawn' }], 0, t(2659, 3665))).toBe(true);
    expect(ranksByTour([{ id: 1917, count: 1, how: 'spawn' }], 0)).toBe(false);
    expect(ranksByTour([{ id: 592, count: 2, how: 'burn' }], 0, t(0, 0))).toBe(false);
});

// Druidic Ritual's meats from the Falador bank to Taverley. The plan lists them by item id: cow, giant rat, bear, chicken.
const DRUID_MEATS: Gather[] = [2132, 2134, 2136, 2138].map(id => ({ id, count: 1, how: 'kill' }));
const FALADOR_BANK = t(2979, 3341), TAVERLEY = t(2925, 3487);
const COW = 2132, RAT = 2134, BEAR = 2136, CHICKEN = 2138;

test('a run of every-kill drops goes by the shortest tour: cow, giant rat, chicken, bear from Falador to Taverley', () => {
    const sets = DRUID_MEATS.map(g => gatherTourTiles(g, [FALADOR_BANK, TAVERLEY]));
    const order = killTourOrder(DRUID_MEATS, FALADOR_BANK, TAVERLEY, sets);
    expect(order.map(k => DRUID_MEATS[k]!.id)).toEqual([COW, RAT, CHICKEN, BEAR]);
    // The shortest tour in plan order is 543 tiles, with the bear last 458 (the rat pen left out).
    const open = (o: number[]) => o.map(k => sets[k]!.filter(u => !(u.x >= 2924 && u.x <= 2936 && u.z >= 3243 && u.z <= 3257)));
    expect(tourCost(FALADOR_BANK, open([0, 1, 2, 3]), TAVERLEY)).toBe(543);
    expect(tourCost(FALADOR_BANK, open(order), TAVERLEY)).toBe(458);
});

test('an NPC beside the quest start that sells for coins alone is asked last, any other NPC keeps its place', () => {
    // The plan of Throne of Miscellania in Shilo Village, where Tai Bwo Wannai Trio ends: flowers, a shortbow, a sickle.
    const list: Gather[] = [{ id: 2472, count: 1, how: 'npc' }, { id: 841, count: 1, how: 'spawn' }, { id: 3899, count: 1, how: 'npc' }];
    const shilo = t(2783, 3087), throne = t(2506, 3865, 1);
    const order = killTourOrder(list, shilo, throne, list.map(g => gatherTourTiles(g, [shilo, throne])));
    expect(order[0]).toBe(1);
    // Ned's rope in Draynor is no errand at a start in Ardougne: the straight line there and back says too little.
    const rope: Gather[] = [{ id: 954, count: 1, how: 'npc' }, { id: 952, count: 1, how: 'spawn' }];
    expect(killTourOrder(rope, t(0, 0), t(2540, 3305), [[t(15, 0)], [t(5, 0)]])).toEqual([0, 1]);
});

test('kill order: other gathers keep their places, a series and a lone kill keep the plan order, a tie keeps it too', () => {
    const coins: Gather = { id: 1781, count: 1, how: 'use' };
    const burn: Gather = { id: 2142, count: 1, how: 'burn' };
    const list: Gather[] = [coins, ...DRUID_MEATS, burn];
    const order = killTourOrder(list, FALADOR_BANK, TAVERLEY, list.map(g => gatherTourTiles(g, [FALADOR_BANK, TAVERLEY])));
    expect(order[0]).toBe(0);
    expect(order[5]).toBe(5);
    expect(order.slice(1, 5).sort()).toEqual([1, 2, 3, 4]);
    expect(order.slice(1, 5)).not.toEqual([1, 2, 3, 4]);
    const lone: Gather[] = [DRUID_MEATS[3]!, coins, DRUID_MEATS[0]!];
    expect(killTourOrder(lone, FALADOR_BANK, TAVERLEY, lone.map(g => gatherTourTiles(g, [FALADOR_BANK, TAVERLEY])))).toEqual([0, 1, 2]);
    // Goblin mail drops by chance: a series of kills keeps its place.
    const series: Gather[] = [{ id: 288, count: 1, how: 'kill' }, DRUID_MEATS[3]!];
    expect(killTourOrder(series, FALADOR_BANK, TAVERLEY, series.map(g => gatherTourTiles(g, [FALADOR_BANK, TAVERLEY])))).toEqual([0, 1]);
    expect(killTourOrder([DRUID_MEATS[3]!, DRUID_MEATS[0]!], t(0, 0), t(20, 0), [[t(10, 0)], [t(10, 0)]])).toEqual([0, 1]);
    expect(killTourOrder([DRUID_MEATS[3]!, DRUID_MEATS[0]!], t(0, 0), t(20, 0), [[t(15, 0)], [t(5, 0)]])).toEqual([1, 0]);
});

test('a mainland glass tour fills the bucket while still at the Rellekka beach', () => {
    const start = t(3254, 3420), end = t(2508, 3634);
    const list: Gather[] = [960, 1925, 1783, 401, 1781, 1775, 1939].map(id =>
        ({ id, count: 1, how: [1783, 1781, 1775].includes(id) ? 'use' : 'spawn' }));
    const sets = list.map(g => gatherTourTiles(g, [start, end]));
    const ids = killTourOrder(list, start, end, sets).map(i => list[i]!.id);
    expect(ids.indexOf(1925)).toBeLessThan(ids.indexOf(1783));
    expect(ids.indexOf(1783)).toBeLessThan(ids.indexOf(1781));
});

// Observatory Quest and Horror from the Deep: spawns + soda ash (range) + molten glass (furnace) optimize over all
// dependency-respecting topological orders and use Kandarin cooking ranges (East Ardougne, Seers, Catherby, Yanille).
test('dependency-respecting topological tour uses Kandarin ranges and places independent planks near the destination', () => {
    const SEERS_BANK = t(2727, 3493), OBSERVATORY = t(2439, 3187);
    const list: Gather[] = [
        { id: 960, count: 3, how: 'spawn' }, { id: 1783, count: 1, how: 'spawn' }, { id: 401, count: 1, how: 'spawn' },
        { id: 1781, count: 1, how: 'use' }, { id: 1775, count: 1, how: 'use' },
    ];
    const obsSets = list.map(g => gatherTourTiles(g, [SEERS_BANK, OBSERVATORY]));
    const obsOrder = killTourOrder(list, SEERS_BANK, OBSERVATORY, obsSets);
    const obsIds = obsOrder.map(k => list[k]!.id);
    // Recipe constraints: seaweed (401) before soda ash (1781); sand (1783) and soda ash (1781) before glass (1775).
    expect(obsIds.indexOf(401)).toBeLessThan(obsIds.indexOf(1781));
    expect(obsIds.indexOf(1783)).toBeLessThan(obsIds.indexOf(1775));
    expect(obsIds.indexOf(1781)).toBeLessThan(obsIds.indexOf(1775));
    // Without unreachable Crandor plank (2856,3236), mainland Barbarian Outpost planks (2556,3573) run after seaweed (401).
    expect(obsIds).toEqual([401, 960, 1781, 1783, 1775]);
    expect(tourCost(SEERS_BANK, obsOrder.map(k => obsSets[k]!), OBSERVATORY)).toBeLessThan(1200);

    // Horror from the Deep (Magic Guild -> Lighthouse): independent Barbarian Outpost planks (960) move last, right
    // before the Lighthouse, and seaweed (401) immediately precedes soda ash (1781) so seaweedForRange fires.
    const MAGIC_GUILD = t(2595, 3088), LIGHTHOUSE = t(2508, 3634);
    const horSets = list.map(g => gatherTourTiles(g, [MAGIC_GUILD, LIGHTHOUSE]));
    const horOrder = killTourOrder(list, MAGIC_GUILD, LIGHTHOUSE, horSets);
    const horIds = horOrder.map(k => list[k]!.id);
    expect(horIds).toEqual([401, 1781, 1783, 1775, 960]);
    expect(tourCost(MAGIC_GUILD, horOrder.map(k => horSets[k]!), LIGHTHOUSE)).toBeLessThan(950);
    // Kandarin ranges are included for soda ash (1781).
    expect(horSets[3]!.some(p => p.x === 2648 && p.z === 3297)).toBe(true);
});

test('mixed-how topological tour orders Dragon Slayer and Goblin Diplomacy without backtracking and preserves milk->bucket dependency', () => {
    const FALADOR_WEST = t(2945, 3368);

    // Dragon Slayer (7 gathers: spawn, npc, mine, use, combine, use, spawn): Falador Barmaid (1907) and
    // Falador fountain (1929) run locally before crossing west to Fishing Guild / Barbarian Outpost.
    const CHAMPIONS_GUILD = t(3190, 3358);
    const dragon: Gather[] = [
        { id: 960, count: 3, how: 'spawn' }, { id: 1907, count: 1, how: 'npc' }, { id: 434, count: 1, how: 'mine' },
        { id: 1929, count: 1, how: 'use' }, { id: 1761, count: 1, how: 'combine' }, { id: 1791, count: 1, how: 'use' },
        { id: 301, count: 1, how: 'spawn' },
    ];
    const dragonSets = dragon.map(g => gatherTourTiles(g, [FALADOR_WEST, CHAMPIONS_GUILD]));
    const dragonOrder = killTourOrder(dragon, FALADOR_WEST, CHAMPIONS_GUILD, dragonSets);
    const dragonIds = dragonOrder.map(k => dragon[k]!.id);
    expect(dragonIds[0]).toBe(1907);
    expect(dragonIds.indexOf(434)).toBeLessThan(dragonIds.indexOf(1761));
    expect(dragonIds.indexOf(1929)).toBeLessThan(dragonIds.indexOf(1761));
    expect(dragonIds.indexOf(1761)).toBeLessThan(dragonIds.indexOf(1791));
    // Without unreachable Crandor plank (2856,3236), mainland Barbarian Outpost planks (2556,3573) cost 1240 vs unsorted >1400.
    expect(tourCost(FALADOR_WEST, dragonOrder.map(k => dragonSets[k]!), CHAMPIONS_GUILD)).toBeLessThan(1300);
    expect(tourCost(FALADOR_WEST, dragonSets, CHAMPIONS_GUILD)).toBeGreaterThan(1400);

    // Goblin Diplomacy (7 gathers: kill, pick, npc, npc, npc, combine, npc): Falador Park woad (1793) and
    // Draynor dyes run before Goblin Village kills (288), landing right at the quest start.
    const GOBLIN_VILLAGE = t(2957, 3504);
    const gobdip: Gather[] = [
        { id: 288, count: 3, how: 'kill' }, { id: 1957, count: 2, how: 'pick' }, { id: 1793, count: 2, how: 'npc' },
        { id: 1763, count: 1, how: 'npc' }, { id: 1765, count: 1, how: 'npc' }, { id: 1769, count: 1, how: 'combine' },
        { id: 1767, count: 1, how: 'npc' },
    ];
    const gobSets = gobdip.map(g => gatherTourTiles(g, [FALADOR_WEST, GOBLIN_VILLAGE]));
    const gobOrder = killTourOrder(gobdip, FALADOR_WEST, GOBLIN_VILLAGE, gobSets);
    const gobIds = gobOrder.map(k => gobdip[k]!.id);
    expect(gobIds[gobIds.length - 1]).toBe(288);
    expect(gobIds.indexOf(1957)).toBeLessThan(gobIds.indexOf(1765));
    expect(gobIds.indexOf(1763)).toBeLessThan(gobIds.indexOf(1769));
    expect(gobIds.indexOf(1765)).toBeLessThan(gobIds.indexOf(1769));
    expect(gobIds.indexOf(1793)).toBeLessThan(gobIds.indexOf(1767));
    expect(tourCost(FALADOR_WEST, gobOrder.map(k => gobSets[k]!), GOBLIN_VILLAGE)).toBeLessThan(650);
    expect(tourCost(FALADOR_WEST, gobSets, GOBLIN_VILLAGE)).toBeGreaterThan(800);

    // Milk (1927) must keep its bucket (1925) dependency even when visiting the cow first would be shorter.
    const milkList: Gather[] = [{ id: 1925, count: 1, how: 'spawn' }, { id: 1927, count: 1, how: 'milk' }];
    expect(killTourOrder(milkList, t(0, 0), t(100, 0), [[t(90, 0)], [t(10, 0)]])).toEqual([0, 1]);
});

test('gatherItems walks the druid meats in tour order, the rats at 2999,3194 and not in the pen', async () => {
    const player = { worldX: FALADOR_BANK.x, worldZ: FALADOR_BANK.z, level: 0 };
    const inventory: { id: number; count: number }[] = [];
    const s = { sdk: { getState: () => ({ player, inventory, groundItems: [], npcs: [] }) }, tick: () => 1 } as unknown as Session;
    const sites: [number, number, number][] = [];
    const why = await gatherItems(s, {} as Parameters<typeof gatherItems>[1], DRUID_MEATS, async to => {
        const id = [COW, RAT, BEAR, CHICKEN].find(m => killSpawns(m).some(u => u.x === to.x && u.z === to.z && u.level === to.level))!;
        sites.push([id, to.x, to.z]);
        player.worldX = to.x;
        player.worldZ = to.z;
        inventory.push({ id, count: 1 });
        return { ok: true };
    }, { destination: TAVERLEY });
    expect(why).toBeNull();
    expect(sites.map(x => x[0])).toEqual([COW, RAT, CHICKEN, BEAR]);
    expect(sites[0]!.slice(1)).toEqual([3027, 3307]);
    // From the cows the pen is nearer by straight line (2934,3254 at 96 tiles, 2999,3194 at 113); the rat goes before
    // the chicken, not the bear.
    expect(sites[1]!.slice(1)).toEqual([2999, 3194]);
    expect(near(t(sites[2]![1], sites[2]![2]), t(3027, 3307), 25)).toBe(true);
    expect(near(t(sites[3]![1], sites[3]![2]), TAVERLEY, 45)).toBe(true);
});

test('with no destination and one gather the nearest-first order stands', () => {
    const src = [t(10, 10), t(50, 50)];
    expect(rankSourcesForTour(src, [], t(0, 0), null)).toEqual(src);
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
import { seaweedForRange, nextKillPack, KILL_PACK_TILES, isSeaIslandMine, nextMineSite, preferMineClusters, MINE_SOURCES } from '../src/gather';

test('a depleted village moves to the other pack once per kill', () => {
    expect(nextKillPack(288, t(2952,3506), 9, 0)).toEqual(t(2953,3484));
    expect(nextKillPack(288, t(2953,3484), 10, 9)).toEqual(t(2955,3501));
    expect(nextKillPack(288, t(2953,3484), 9, 9)).toBeUndefined();
    expect(nextKillPack(288, t(2952,3506), 0, 0)).toBeUndefined();
});

test('a depleted pack moves to the nearest spawn out of view, once per kill', () => {
    // Route chain 50298528624 seed 7: the chicken pack at 2790,3064 was empty and the next chicken stood 21 tiles east.
    expect(nextKillPack(526, t(2790,3064), 2, 0)).toEqual(t(2808,3067));
    expect(nextKillPack(526, t(2790,3064), 2, 2)).toBeUndefined();
    // Lumbridge goblins: the east pack is out of view (18 tiles) and in reach.
    expect(nextKillPack(288, t(3234,3220), 1, 0)).toEqual(t(3250,3238));
    // No spawn of the source within KILL_PACK_TILES: stay and wait.
    expect(nextKillPack(526, t(2790 + KILL_PACK_TILES + 200, 3064), 1, 0)).toBeUndefined();
});

test('a lighthouse glass trip uses the northern beach before trying offshore spawns', () => {
    const sources = [{x:2975,z:3013,level:0},{x:2693,z:3727,level:0}];
    expect(seaweedForRange(sources, {x:2500,z:3630,level:0})).toEqual([sources[1], sources[0]]);
    expect(seaweedForRange(sources, {x:2439,z:3187,level:0})).toEqual([sources[1], sources[0]]);
    expect(seaweedForRange(sources, {x:2807,z:3129,level:0})).toEqual(sources);
});

test('preferMineClusters and nextMineSite avoid 2-rock coal depletion and Crandor/Karamja sea-island detours from mainland', () => {
    const fallyWest = t(2945, 3368);
    const seers = t(2715, 3481);
    const coal = MINE_SOURCES[453]!.tiles.filter(p => p.level === 0);
    const ranked = rankSourcesForTour(coal, [], fallyWest, p => Math.max(Math.abs(p.x - seers.x), Math.abs(p.z - seers.z)));
    // Raw Chebyshev tour ranks the 2-rock west-Falador cluster (2909,3363) first and Crandor (2832,3294) second.
    expect(near(ranked[0]!, t(2910, 3366), 5)).toBe(true);
    expect(isSeaIslandMine(t(2837, 3291))).toBe(true);
    expect(isSeaIslandMine(t(2847, 3032))).toBe(true);
    expect(isSeaIslandMine(t(2704, 3328))).toBe(false);

    // Mining 4 coal prefers a >=4-rock mainland cluster (Legends/Ardougne NE 8-rock cluster), never the 2-rock site or Crandor.
    const ordered = preferMineClusters(ranked, 453, 4, fallyWest);
    expect(isSeaIslandMine(ordered[0]!)).toBe(false);
    expect(near(ordered[0]!, t(2910, 3366), 5)).toBe(false);
    expect(near(ordered[0]!, t(2704, 3328), 10)).toBe(true);

    // Fast-respawn clay (434) keeps the 2-rock Rimmington site first even for count 6 (Doric's Quest).
    const rimClay = [t(2986, 3239), t(2987, 3240), t(3028, 9808), t(3030, 9809), t(3030, 9810), t(3053, 9818), t(3054, 9819), t(3055, 9819)];
    expect(preferMineClusters(rimClay, 434, 6, fallyWest)[0]).toEqual(t(2986, 3239));

    // nextMineSite from mainland west-Falador never jumps across the sea to Crandor (2837,3291).
    const nextFromWestFally = nextMineSite([t(2837, 3291), t(2835, 3245)], t(2910, 3363), [], null);
    expect(nextFromWestFally).toBeNull();
});

test('a gather that starts outside the Feldip Hills leaves their onions out', () => {
    const inHills = (t: { x: number; z: number }) => t.x >= 2430 && t.x <= 2690 && t.z >= 2880 && t.z < 3060;
    const onions = { id: 1957, count: 2, how: 'pick' as const };
    // Castle Wars bank, Goblin Village, and the Feldip Hills themselves.
    const tiles = gatherTourTiles(onions, [{ x: 2443, z: 3083, level: 0 }, { x: 2957, z: 3508, level: 0 }])!;
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.some(inHills)).toBe(false);
    expect(gatherTourTiles(onions, [{ x: 2600, z: 2970, level: 0 }])!.some(inHills)).toBe(true);
});
