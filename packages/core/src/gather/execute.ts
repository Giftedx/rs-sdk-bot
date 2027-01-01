// In-game gathering loop shared by scripts/quest-sweep.ts and scripts/gather-spawn.ts.
import { accountOf } from '../bot';
import type { Session } from '../inprocess';
import { componentId } from '../logout';
import { canFitGroundItem, canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../loot';
import { locsByDistance, spawnsByDistance } from '../spawn-index';
import { waitTicks, waitUntil } from '../ticks';
import { coldTripScope } from '../route-plan';
import { npcDead } from '../prayer-guard';
import { gameText, gameTextWatch, messageCursor, pickLockAnswer, type MessageLike, type PickLockOutcome } from '../game-messages';
import { targetsMe } from '../randomevents';
import { offlineRespawnAsk, RESPAWN_MARGIN_TICKS } from '../wait-offline';
import { accountServer } from '../quest-complete';
import { goTo, walkRoute } from '../walk';
import { isAnyWindowOpen, isServiceWindowOpen } from '../windows';
import { loadTransports, type World } from '../world';
import { resolveInterfaceOption, resolveSkillDialogProduct } from '../../../../vendor/rs-sdk/sdk/action-quantity';
import { castsPerKill, killAttempts, magicKit, rangedKit, sharedDrops, type MagicKit } from './combat';
import { readCrowd, type Crowd } from './crowd';
import { objSpotter, raceObjTake, type ObjSpotter } from './respawn-race';
import {
    AXES,
    BUCKET,
    BURN_SOURCES,
    CHOP_SOURCES,
    CLUSTER,
    COMBINE_CHOICE,
    COMBINE_COMPONENT,
    COMBINE_SOURCES,
    COWS,
    FIRE_TICKS,
    IDENTIFY_SOURCES,
    KILL_SOURCES,
    LOC_SOURCES,
    MILK,
    MINE_SOURCES,
    NPC_SOURCES,
    PICKAXES,
    PICK_SOURCES,
    TINDERBOX,
    USE_SOURCES,
    count,
    cows,
    killSpawns,
    nearest,
    openTiles,
    pickedRoomAt,
    seriesCosts,
    seriesSpawns,
    type Gather,
    type PickedRoom,
    type Tile,
    type UseRefill,
} from './sources';

// 'unreachable': the source has no route, and the walk skips the rest of its cluster.
// 'taken': a rival emptied the clicked rock or tree, so the series clicks the next one at once and the try does not count.
type StepOutcome = 'wait' | 'continue' | 'break' | 'unreachable' | 'depleted' | 'taken' | { error: string };
/** The most taken rocks or trees that take no try from a series. */
const TAKEN_ROCKS = 60;
/**
 * A stop on another walk leaves a mine after this many taken rocks or ticks, counted over all its rock groups: live stops
 * at the Coal Trucks spent 300 ticks on 3 and 4 coal, and one limit a group only moved the bot to the next group.
 */
const PASSING_TAKEN_ROCKS = 3;
const PASSING_MINE_TICKS = 100;
/** An own ore or log can reach the pack a tick after its source turns bare. */
const OWN_ORE_TICKS = 1;
// A live Ironman mine gather that may settle a coal respawn offline: `mined` when this gather has confirmed ore,
// `nextSite` the coal site on the way that it walks to before it asks for the wait.
type CoalOffline = { mined: boolean; nextSite: Tile | null };
const COAL_RESPAWN_TICKS = 100;
// Mithril and adamantite rocks (mine.dbrow 400 and 800 ticks; 270 and 540 on the live server) outlast the wait at a bare
// rock: live HaggisNew stood 190 ticks at two adamantite rocks that a rival had mined.
const LONG_ROCK_ORES: ReadonlySet<number> = new Set([447, 449]);
type GatherCtx = {
    s: Session;
    st: () => any;
    held: (id: number) => number;
    here: () => Tile;
    walk: (to: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }>;
    gathers: readonly Gather[];
    targets: ReadonlyMap<number, number>;
    blockedGround: Set<string>;
    groundKey: (item: { id: number; x: number; z: number }) => string;
    // The spawn spotters of this gather run, by item and source tile (stepSpawn).
    spotters: Map<string, { tiles: Tile[]; spotter: ObjSpotter }>;
    // The pack count of each item id when the gather run started (gemToDrop).
    startPack: ReadonlyMap<number, number>;
    /** The items that the server refused for space while the pack held one of them: they do not stack. */
    noStack: Set<number>;
    /** The last game text that came with a missed pickup, by item. */
    lastText: Map<number, string>;
};

// The uncut gems that a mining swing can add (mining.rs2 [proc,mining_gem_table], a roll of 1 in 256 a swing), cheapest
// first: sapphire, emerald, ruby, diamond.
export const MINING_GEMS = [1623, 1621, 1619, 1617] as const;

// The cheapest gem that came into the pack during this gather run and that no gather of the run asks for. A plan that
// sizes its ores to the free slots fills the pack when a gem arrives (route-chain 50032824594 s9 smith-15-unlock: pickaxe,
// 12 copper, 12 tin, an uncut sapphire and 2 of 3 iron). An item the run asks for or held at its start is never chosen.
export function gemToDrop(
    inv: readonly { id: number; count: number; slot: number }[],
    startPack: ReadonlyMap<number, number>,
    requested: ReadonlyMap<number, number>,
): { id: number; count: number; slot: number } | undefined {
    for (const id of MINING_GEMS) {
        if (requested.has(id)) continue;
        if (count(inv, id) <= (startPack.get(id) ?? 0)) continue;
        const item = inv.find(i => i.id === id);
        if (item) return item;
    }
    return undefined;
}

// A full pack: drop a gem that came during the run and mine on, else stop with the error.
async function fullPack(ctx: GatherCtx, full: { error: string }): Promise<StepOutcome> {
    const { s, st } = ctx;
    const gem = gemToDrop(st()?.inventory ?? [], ctx.startPack, ctx.targets);
    if (!gem) return full;
    const r: any = await s.bot.dropItem(gem as any, 1);
    if (!r?.success) return full;
    await waitUntil(s, () => (st()?.inventory ?? []).length < 28, { timeoutTicks: 3 });
    if ((st()?.inventory ?? []).length >= 28) return full;
    console.log(`QUEST_SWEEP_GEM_DROP ${JSON.stringify({ gem: gem.id })}`);
    return 'continue';
}

// A gather walks to at most SOURCE_WALKS sources, nearest first, from the SOURCE_CANDIDATES nearest tiles. The tiles of
// a cluster with no route are skipped (gatherItems), so the list reaches past it: the six nearest giant rat spawns from
// the Falador cow field can all lie in the Taverley pen, which has no route.
const SOURCE_WALKS = 6;
const SOURCE_CANDIDATES = 24;
// The refused walks (no route found) that take no walk from the budget: they cost no game tick.
const NO_ROUTE_SOURCES = 24;
/** The Feldip Hills south of Yanille and Castle Wars. */
const inFeldipHills = (t: Tile): boolean => t.level === 0 && t.x >= 2430 && t.x <= 2690 && t.z >= 2880 && t.z < 3060;
/**
 * Leaves out the Feldip Hills for a walk that starts outside them, unless no other place is left. The straight line from
 * Castle Wars to their onions at 2581,2968 is 138 tiles, and the planned way costs 501 ticks (live HaggisAgain, Goblin
 * Diplomacy). The tour still adds them from a destination inside the hills (gatherTourTiles).
 */
function withoutFeldipDetour(sources: readonly Tile[], here: Tile): Tile[] {
    const near = inFeldipHills(here) ? [] : sources.filter(t => !inFeldipHills(t));
    return near.length ? near : [...sources];
}
function gatherSources(g: Gather, here: Tile, skill: (name: string) => number, wearing?: (id: number) => boolean, destination?: Tile, crowd?: Crowd): Tile[] {
    if (g.how === 'combine' || g.how === 'burn' || g.how === 'identify') return [here];
    return withoutFeldipDetour(openTiles(
        g.how === 'milk' ? nearest(cows(), here)
            : g.how === 'loc' ? [LOC_SOURCES[g.id]!.tile]
            : g.how === 'kill' ? ((KILL_SOURCES[g.id]?.chance ?? 1) < 1 ? seriesSpawns(g.id, g.count, here, destination, crowd) : nearest(killSpawns(g.id), here))
            : g.how === 'pick' ? locsByDistance(PICK_SOURCES[g.id]!.loc, here)
            : g.how === 'npc' ? [NPC_SOURCES[g.id]!.tile]
            : g.how === 'use' ? nearest(USE_SOURCES[g.id]!.tiles, here)
            : g.how === 'mine' ? nearest(MINE_SOURCES[g.id]!.tiles, here)
            : g.how === 'chop' ? nearest(CHOP_SOURCES[g.id]!.tiles, here)
            : spawnsByDistance(g.id, here),
        skill,
        wearing,
    ), here).slice(0, SOURCE_CANDIDATES);
}

/**
 * The first spawn of each cluster past the nearest SOURCE_CANDIDATES, nearest first. The 24 swamp tar spawns nearest to
 * Varrock all lie in Morytania, which is closed without Priest in Peril, and the Lumbridge swamp ones come after them.
 */
export function fartherSpawns(spawns: readonly Tile[], tried: readonly Tile[]): Tile[] {
    const out: Tile[] = [];
    for (const t of spawns) {
        if (out.length >= SOURCE_CANDIDATES) break;
        if (![...tried, ...out].some(u => sameCluster(u, t))) out.push(t);
    }
    return out;
}

// The gather tour: each gather takes the source with the cheapest walk to it plus the walk on through the later
// gathers to the destination (the quest start). Distances are Chebyshev tiles, so the ranking holds only where the
// straight line is a fair guide: a source from a fixed table (rocks, trees, plants, locs, NPCs, cows) looks ahead, and a
// ground spawn looks ahead only when it is the last gather with a place. A spawn earlier in the list keeps the nearest
// first: spawn lists hold blocked tiles and tiles with no route (Morytania's swamp tar east of the Salve), and a
// Chebyshev pick toward a far destination favours them. A combine, burn or identify step has no place of its own; a
// series of kills for a drop by chance keeps seriesSpawns.
const TOUR_REPS = 16;
const TOUR_SPREAD = 8;
const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const sameCluster = (a: Tile, b: Tile) => a.level === b.level && cheb(a, b) <= CLUSTER;
// Slow-respawn rocks (100t+ in mine.dbrow: coal, silver, gold, mithril, adamant, runite). Depleting a cluster smaller
// than the requested count forces either a 100t+ respawn wait or a second walk.
const SLOW_ROCK_ORES: ReadonlySet<number> = new Set([453, 442, 444, 447, 449, 451]);
// Sea-island surface mines (Crandor 2816..2879,3232..3319 and Karamja) require a boat/volcano detour despite short
// straight-line Chebyshev distance from Falador/Port Sarim (e.g. Seaman Lorris 498-cost detour for Elemental Workshop coal).
export const isSeaIslandMine = (t: Tile): boolean =>
    t.level === 0 && (
        (t.x >= 2816 && t.x <= 2879 && t.z >= 3232 && t.z <= 3319)
        || (t.x >= 2688 && t.x <= 2960 && (t.z <= 3190 || (t.x <= 2825 && t.z <= 3240)))
    );

/**
 * Reorders mining candidate tiles so mainland miners avoid sea-island mines (Crandor/Karamja) and slow-respawn
 * multi-ore gathers (`count > 1`) prefer clusters with at least `count` rocks over undersized clusters that guarantee
 * depletion (preserving the existing tour/distance order within each tier).
 */
export function preferMineClusters(sources: readonly Tile[], oreId: number, need: number, here: Tile): Tile[] {
    if (sources.length <= 1) return [...sources];
    const fromMainland = !isSeaIslandMine(here);
    const hasMainland = fromMainland && sources.some(t => !isSeaIslandMine(t));
    const checkSize = need > 1 && SLOW_ROCK_ORES.has(oreId);
    const counts = checkSize
        ? sources.map(t => {
            let n = 0;
            for (const u of sources) if (sameCluster(t, u)) n++;
            return n;
        })
        : null;
    const tier = (t: Tile, idx: number): number => {
        const island = hasMainland && isSeaIslandMine(t) ? 2 : 0;
        const small = counts && counts[idx]! < need ? 1 : 0;
        return island + small;
    };
    return sources
        .map((t, i) => ({ t, i, tier: tier(t, i) }))
        .sort((a, b) => a.tier - b.tier || a.i - b.i)
        .map(x => x.t);
}
const placeless = (g: Gather) => g.how === 'combine' || g.how === 'burn' || g.how === 'identify';
const killSeries = (g: Gather) => g.how === 'kill' && (KILL_SOURCES[g.id]?.chance ?? 1) < 1;
/** A kill series that is priced by its place and by the players there (KILL_SOURCES `series`). */
const crowdPriced = (g: Gather) => killSeries(g) && KILL_SOURCES[g.id]?.series !== undefined;
/** The ticks between two looks at the other players during a kill series. */
const CROWD_LOOK_TICKS = 100;
/** Another place must cost less than this share of the place at hand: one look counts the players. */
const CROWD_MOVE_SHARE = 0.7;
/** The place that a kill series moves to, or undefined while the place at `here` is good enough. */
export function cheaperPlace(g: Gather, here: Tile, open: typeof openTiles, crowd: Crowd, skill: (name: string) => number, wearing?: (id: number) => boolean, dest?: Tile): Tile | undefined {
    const costs = seriesCosts(g.id, g.count, here, dest, crowd), can = new Set(open(costs.map(x => x.t), skill, wearing));
    const stay = costs.find(x => sameCluster(x.t, here)), best = costs.find(x => can.has(x.t) && !sameCluster(x.t, here));
    return stay && best && best.c < CROWD_MOVE_SHARE * stay.c ? best.t : undefined;
}
/** The other players at the first spawn of each place of the priced series, for the log. */
const crowdView = (gathers: readonly Gather[], crowd: Crowd) => gathers.filter(crowdPriced).map(g => {
    const places: Tile[] = [];
    for (const t of seriesSpawns(g.id, g.count, { x: 0, z: 0, level: 0 })) if (!places.some(p => sameCluster(p, t))) places.push(t);
    return { item: g.id, players: places.map(t => [t.x, t.z, crowd(t)]) };
});
const tableSources = (g: Gather) => g.how === 'mine' || g.how === 'chop' || g.how === 'use' || g.how === 'npc' || g.how === 'loc' || g.how === 'pick' || g.how === 'milk';

// Whether gather `i` of `gathers` ranks its sources by the tour, given the destination.
export function ranksByTour(gathers: readonly Gather[], i: number, destination?: Tile): boolean {
    const g = gathers[i]!;
    if (placeless(g) || killSeries(g)) return false;
    const later = gathers.slice(i + 1).some(h => !placeless(h));
    if (tableSources(g)) return later || !!destination;
    return !later && !!destination;
}

// The source tiles a gather's tour considers: the nearest from each anchor (the start and the destination), thinned to
// one tile in each TOUR_SPREAD box. Null for a gather with no place of its own.
export function gatherTourTiles(g: Gather, anchors: readonly Tile[], skill: (name: string) => number = () => 99, wearing?: (id: number) => boolean, crowd?: Crowd): Tile[] | null {
    if (placeless(g)) return null;
    if (killSeries(g)) return gatherSources(g, anchors[0]!, skill, wearing, anchors[1], crowd).slice(0, 1);
    const reps: Tile[] = [];
    for (const a of anchors) {
        for (const t of gatherSources(g, a, skill, wearing)) {
            if (reps.length >= TOUR_REPS) break;
            if (!reps.some(r => r.level === t.level && cheb(r, t) <= TOUR_SPREAD)) reps.push(t);
        }
    }
    return reps;
}

// The cheapest walk from `t` through one source of each later gather to the destination.
export function tourCostToGo(rest: readonly (readonly Tile[] | null)[], destination?: Tile): (t: Tile) => number {
    const sets = rest.filter((s): s is readonly Tile[] => !!s && s.length > 0);
    const end = (t: Tile) => (destination ? cheb(t, destination) : 0);
    if (!sets.length) return end;
    let v = sets[sets.length - 1]!.map(end);
    for (let k = sets.length - 2; k >= 0; k--) {
        const next = sets[k + 1]!, nv = v;
        v = sets[k]!.map(u => { let m = Infinity; for (let j = 0; j < next.length; j++) m = Math.min(m, cheb(u, next[j]!) + nv[j]!); return m; });
    }
    const first = sets[0]!, v0 = v;
    return t => { let m = Infinity; for (let j = 0; j < first.length; j++) m = Math.min(m, cheb(t, first[j]!) + v0[j]!); return m; };
}

// A gather's sources ranked by the walk to each plus the cheapest walk on through the later gathers to the destination.
// With nothing after it the nearest-first order stands. `credit` is taken off a source's cost (stopCredit).
export function rankSourcesForTour(sources: readonly Tile[], extra: readonly Tile[], here: Tile, toGo: ((t: Tile) => number) | null, credit: (t: Tile) => number = () => 0): Tile[] {
    if (!toGo) return [...sources];
    const all = [...sources];
    for (const t of extra) if (!all.some(u => u.x === t.x && u.z === t.z && u.level === t.level)) all.push(t);
    return all.map((t, i) => ({ t, i, c: cheb(here, t) + toGo(t) - credit(t) })).sort((a, b) => a.c - b.c || a.i - b.i).map(x => x.t);
}

// A `use` source beside a source of a later gather adds no walk, while a source between two stops only seems to add none:
// the straight line passes walls. From the Falador general store to the pie dish in the Varrock palace kitchen, the pump
// at 3038,3353 is 4 Chebyshev tiles cheaper than the kitchen sink at 3224,3494, and its walk is 474 tiles against 331.
const STOP_REACH = 4;
const STOP_CREDIT = 8;
export function stopCredit(rest: readonly (readonly Tile[] | null)[]): (t: Tile) => number {
    const stops = rest.flatMap(set => set ?? []);
    return t => (stops.some(u => u.level === t.level && cheb(u, t) <= STOP_REACH) ? STOP_CREDIT : 0);
}

// The shortest walk from `start` through one tile of each set, in list order, to the destination (Chebyshev tiles). A
// null or empty set (a gather with no place of its own) adds nothing.
export function tourCost(start: Tile, sets: readonly (readonly Tile[] | null)[], destination?: Tile): number {
    let at: readonly Tile[] = [start], v = [0];
    for (const set of sets) {
        if (!set?.length) continue;
        const from = at, cost = v;
        v = set.map(t => { let m = Infinity; for (let j = 0; j < from.length; j++) m = Math.min(m, cost[j]! + cheb(from[j]!, t)); return m; });
        at = set;
    }
    let best = Infinity;
    for (let j = 0; j < at.length; j++) best = Math.min(best, v[j]! + (destination ? cheb(at[j]!, destination) : 0));
    return best;
}

// The giant rat pen south-west of Falador (2925-2935, 3244-3256): the route graph finds no route to 2925,3256 from the
// Falador bank, the cow fields, the 2999,3194 rats, the bears at 2965,3465 and 3159,3233 or the chickens at 3185,3277,
// and none to 2928,3244 or 2934,3254 from the Falador bank. A gather walks there only after another rat site fails (the rat rule
// in gatherItems), and a tour does not count it.
const RAT_PEN = { x0: 2924, x1: 2936, z0: 3243, z1: 3257 };
const inRatPen = (t: Tile) => t.level === 0 && t.x >= RAT_PEN.x0 && t.x <= RAT_PEN.x1 && t.z >= RAT_PEN.z0 && t.z <= RAT_PEN.z1;

// A kill for a drop that comes every kill takes no input, and every step that uses its drop comes after the whole run of
// such kills, so a run of them can go in any order. gatherItems takes, for each run of two to KILL_ORDER_EXACT kills,
// the order with the shortest tour from the start through one source of every gather to the destination (tourCost over
// the gathers' tour tiles, the rat pen left out). Of equal tours the one nearest the plan order wins (the first in
// lexicographic order of plan indices). Every other gather keeps its place.
// Druidic Ritual's four meats from the Falador bank to Taverley: the plan lists them by item id (cow, giant rat, bear,
// chicken), and hosted route chain 50062386793 seed 7 walked them as 3027,3307, 2999,3194, 3159,3233, 3185,3277, then
// 305 tiles to Taverley. Cow, giant rat, chicken, bear has a 458-tile tour against 543 in the plan order: the cows south
// of Falador, the 2999,3194 rats, the chickens beside the cows, the Taverley bears. The route graph prices the walked
// tour at 903 and this one at about 731.
// A ground spawn takes no input either, so it joins such a run. Observatory Quest from the Seers' bank (live IronKilt
// plan-34-qp-early-xp) walked its spawns in plan order, planks north of Ardougne, sand at Yanille, seaweed at Rellekka,
// then the Falador range and furnace: 2,249 ticks to stage. Sand, seaweed, planks is a 1,374-tile tour against 1,606.
export const KILL_ORDER_EXACT = 6;
const TOPO_ORDER_EXACT = 8;
// An NPC beside the quest start that asks for coins alone joins it too, so its errand comes last. Throne of Miscellania
// from Shilo Village kept its list order: flowers on Miscellania, a shortbow in Taverley, a sickle on Miscellania again.
// That took 1,265 ticks to stage (hosted run 51757821094 seed 7), against 375 to 502 with one trip to the island.
const START_NPC_REACH = 40;
const soldAtStart = (g: Gather, destination: Tile | undefined) => g.how === 'npc' && !!destination && !gatherInputIds(g).length
    && cheb(NPC_SOURCES[g.id]!.tile, destination) <= START_NPC_REACH;
const freeKill = (g: Gather, destination: Tile | undefined) => g.how === 'spawn' || (g.how === 'kill' && !killSeries(g)) || soldAtStart(g, destination);
function gatherInputIds(g: Gather): number[] {
    if (g.how === 'use') {
        const src = USE_SOURCES[g.id];
        if (!src) return [];
        return src.refill ? [...src.uses, src.refill.back, ...src.refill.remake] : [...src.uses];
    }
    if (g.how === 'combine') return [...(COMBINE_SOURCES[g.id] ?? [])];
    if (g.how === 'identify') {
        const src = IDENTIFY_SOURCES[g.id];
        return src ? [src.from] : [];
    }
    if (g.how === 'burn') {
        const src = BURN_SOURCES[g.id];
        return src ? (src.uses !== undefined ? [src.logs, src.uses, TINDERBOX] : [src.logs, TINDERBOX]) : [];
    }
    if (g.how === 'npc') return (NPC_SOURCES[g.id]?.needs ?? []).map(n => n.id);
    if (g.how === 'milk') return [BUCKET];
    if (g.how === 'mine') return [...PICKAXES];
    if (g.how === 'chop') return [...AXES];
    return [];
}

/**
 * Dependency-respecting topological tour order when a gather list (<= TOPO_ORDER_EXACT) has at least one in-list
 * producer->consumer edge (e.g. Observatory Quest, Horror from the Deep, Dragon Slayer, Goblin Diplomacy).
 * Uses incremental frontier DP with lossless branch-and-bound pruning (`minV >= bestCost`), preserving exact
 * `tourCost` and lexicographic tie-breaking with the plan order.
 */
export function killTourOrder(gathers: readonly Gather[], start: Tile, destination: Tile | undefined, sets: readonly (readonly Tile[] | null)[]): number[] {
    let order = gathers.map((_, i) => i);
    const open = sets.map(s => s && s.filter(t => !inRatPen(t)));
    // Price the beach the walk will actually visit. Otherwise an island shortcut can put the range
    // before the pit even when the bucket can be filled beside the seaweed.
    if (mainlandAsh(gathers, destination) && gathers.some(g => g.id === 1783 && g.how === 'use')) {
        const i = gathers.findIndex(g => g.id === 401 && g.how === 'spawn');
        const beach = open[i]?.filter(northBeach);
        if (beach?.length) open[i] = beach;
    }
    const cost = (o: readonly number[]) => tourCost(start, o.map(k => open[k] ?? null), destination);
    if (gathers.length >= 2 && gathers.length <= TOPO_ORDER_EXACT) {
        const deps: number[][] = gathers.map(() => []);
        let hasEdge = false;
        for (let i = 0; i < gathers.length; i++) {
            const inputs = new Set(gatherInputIds(gathers[i]!));
            for (let j = 0; j < i; j++) {
                if (inputs.has(gathers[j]!.id) || gathers[j]!.id === gathers[i]!.id) {
                    deps[i]!.push(j);
                    hasEdge = true;
                }
            }
        }
        if (hasEdge) {
            let best = order, bestCost = cost(order);
            const used = new Array<boolean>(gathers.length).fill(false);
            const taken: number[] = [];
            const pickTopo = (at: readonly Tile[], v: readonly number[]) => {
                if (taken.length === gathers.length) {
                    let c = Infinity;
                    for (let j = 0; j < at.length; j++) c = Math.min(c, v[j]! + (destination ? cheb(at[j]!, destination) : 0));
                    if (c < bestCost) { best = [...taken]; bestCost = c; }
                    return;
                }
                for (let i = 0; i < gathers.length; i++) {
                    if (used[i]) continue;
                    if (!deps[i]!.every(d => used[d])) continue;
                    const set = open[i];
                    let nextAt = at, nextV = v;
                    if (set?.length) {
                        let minV = Infinity;
                        const nv = new Array<number>(set.length);
                        for (let s = 0; s < set.length; s++) {
                            const t = set[s]!;
                            let m = Infinity;
                            for (let j = 0; j < at.length; j++) m = Math.min(m, v[j]! + cheb(at[j]!, t));
                            nv[s] = m;
                            if (m < minV) minV = m;
                        }
                        if (minV >= bestCost) continue;
                        nextAt = set;
                        nextV = nv;
                    }
                    used[i] = true;
                    taken.push(i);
                    pickTopo(nextAt, nextV);
                    taken.pop();
                    used[i] = false;
                }
            };
            pickTopo([start], [0]);
            return best;
        }
    }
    for (let a = 0; a < gathers.length;) {
        let b = a;
        while (b < gathers.length && freeKill(gathers[b]!, destination)) b++;
        if (b - a < 2 || b - a > KILL_ORDER_EXACT) {
            a = Math.max(b, a + 1);
            continue;
        }
        const head = order.slice(0, a), tail = order.slice(b), run = order.slice(a, b);
        let best = order, bestCost = Infinity;
        const pick = (left: readonly number[], taken: number[]) => {
            if (!left.length) {
                const o = [...head, ...taken, ...tail], c = cost(o);
                if (c < bestCost) { best = o; bestCost = c; }
                return;
            }
            for (let j = 0; j < left.length; j++) pick([...left.slice(0, j), ...left.slice(j + 1)], [...taken, left[j]!]);
        };
        pick(run, []);
        order = best;
        a = b;
    }
    return order;
}

/**
 * The mine site to walk to when every rock in sight at `here` is bare: the first later source outside the bare cluster
 * and the clusters with no route, with its added walk to the destination (Chebyshev tiles at 2 a tick, as the tour
 * ranks) shorter than the coal respawn. The rest of the list is ranked again from `here`. Null when none: the gather
 * then waits (offline when it has confirmed ore).
 */
export function nextMineSite(
    rest: readonly Tile[],
    here: Tile,
    skip: readonly Tile[],
    toGo: ((t: Tile) => number) | null,
    respawnTicks = COAL_RESPAWN_TICKS,
): { site: Tile; rest: Tile[] } | null {
    const fromMainland = !isSeaIslandMine(here);
    const open = rest.filter(t => !sameCluster(t, here) && !skip.some(u => sameCluster(u, t)) && (!fromMainland || !isSeaIslandMine(t)));
    const ranked = rankSourcesForTour(open, [], here, toGo ?? (() => 0));
    const go = toGo ?? (() => 0);
    const site = ranked.find(t => (cheb(here, t) + go(t) - go(here)) / 2 < respawnTicks);
    return site ? { site, rest: [site, ...ranked.filter(t => t !== site)] } : null;
}

// The wait at a kill place that shows no free animal, and how far the wait sees one.
const KILL_EMPTY_WAIT_TICKS = 30, KILL_VIEW_TILES = 15;

/**
 * The spawns of `rest` that an empty kill place in view of `here` rules out: a pen with no animal at one spawn has none
 * at the next. None when no other place is left, or when the walk to it takes longer than the waits at these spawns.
 */
export function emptyKillSpawns(rest: readonly Tile[], here: Tile): Tile[] {
    const inView = rest.filter(t => t.level === here.level && cheb(here, t) <= KILL_VIEW_TILES);
    const next = rest.find(t => !inView.includes(t));
    return next && cheb(here, next) / 2 < KILL_EMPTY_WAIT_TICKS * inView.length ? inView : [];
}

// Source tiles that a walk found no route to (walk/goto.ts "no route to"; a search that ran out of budget proves
// nothing), for each session. A later gather in the session tries them last: Tourist Trap's hammer gather walked toward
// the spawns at 2989,3061 and 2963,3058, which have no route, and a second gather of the item starts from the same
// sources. A quest stage or a skill level can open a route later in the session, so the tiles stay candidates.
const noRouteBySession = new WeakMap<object, Set<string>>();
const tileKey = (t: Tile) => `${t.x},${t.z},${t.level}`;
// Mainland soda ash trips need a range after the beach. The east Karamja
// beach looks closer by straight line but leaves the pack across the sea.
const northBeach = (t: Tile) => t.z >= 3700 && t.x >= 2680 && t.x <= 2730 && t.level === 0;
const mainland = (destination?: Tile) => !!destination && (destination.z >= 3500 || destination.x < 2700);
const mainlandAsh = (gathers: readonly Gather[], destination?: Tile) =>
    mainland(destination) && gathers.some(g => g.id === 1781 && g.how === 'use');
export function seaweedForRange(sources: Tile[], destination?: Tile): Tile[] {
    if (!mainland(destination)) return sources;
    return [...sources.filter(northBeach), ...sources.filter(t => !northBeach(t))];
}
const provedNoRoute = (r: { reason?: string; detail?: string }) => r.reason === 'precondition' && /^no route to\b/.test(r.detail ?? '');
export function noRouteLast(sources: readonly Tile[], noRoute: ReadonlySet<string> | undefined): Tile[] {
    if (!noRoute?.size) return [...sources];
    return [...sources.filter(t => !noRoute.has(tileKey(t))), ...sources.filter(t => noRoute.has(tileKey(t)))];
}

const KNIFE = 946;
const NORMAL_LOGS = 1511;

async function stepChop(ctx: GatherCtx, g: Gather, at: Tile, before: number): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const src = CHOP_SOURCES[g.id]!, inv = st()?.inventory ?? [];
    if (!AXES.some(id => inv.some((i: any) => i.id === id) || s.sdk.getEquipment().some((i: any) => i.id === id))) {
        return { error: `${src.name} needs an axe in the pack` };
    }
    const wc = s.sdk.getSkill('Woodcutting')?.level ?? 1;
    if (wc < src.level) return { error: `${src.name} needs Woodcutting ${src.level}, have ${wc}` };
    const all = (st()?.nearbyLocs ?? [])
        .filter((l: any) => src.locs.includes(l.id) && (l.optionsWithIndex ?? []).some((o: any) => /^chop/i.test(o.text)));
    const tree = all.filter((l: any) => l.reachable !== false).sort((a: any, b: any) => a.distance - b.distance)[0];
    if (!tree && all.length) return 'unreachable';
    if (!tree) {
        if (!await waitUntil(s, () => (st()?.nearbyLocs ?? []).some((l: any) => src.locs.includes(l.id)), { timeoutTicks: 60 })) return 'break';
        return 'continue';
    }
    await clickSource(ctx, tree, /^chop/i);
    if (await sourceTaken(ctx, g, before, src.locs, tree, 25)) return 'taken';
    return held(g.id) > before ? 'wait' : 'continue';
}

const LEVEL_UP = /^(?:@\w{3}@)?Congratulations, you just advanced /;
/**
 * Clicks a rock or tree. The SDK click first closes an open window and waits a tick for it. A level-up window holds no
 * choice and no more pages, and the server closes it on the click (OpLocHandler `clearPendingAction`), so a source in
 * reach is clicked at once.
 */
async function clickSource(ctx: GatherCtx, loc: any, option: RegExp): Promise<any> {
    const { s, st } = ctx;
    const dialog = st()?.dialog;
    const op = (loc.optionsWithIndex ?? []).find((o: any) => option.test(o.text));
    const levelUp = !!dialog?.isOpen && (dialog.allComponents ?? []).some((c: any) => LEVEL_UP.test(c.text ?? ''));
    if (!levelUp || !op || loc.distance > 2 || typeof s.direct !== 'function') return s.bot.interactLoc(loc, option);
    return s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: op.opIndex, reason: 'SDK' });
}

/**
 * Waits for the item of a clicked rock or tree, and says whether a rival emptied the source first. An empty source gives
 * no roll. A live Doric's Quest stood 160 ticks at iron rocks that two rivals emptied four times.
 */
async function sourceTaken(ctx: GatherCtx, g: Gather, before: number, locs: readonly number[], clicked: { x: number; z: number }, timeoutTicks: number): Promise<boolean> {
    const { s, st, held } = ctx;
    const bare = () => !(st()?.nearbyLocs ?? []).some((l: any) => l.x === clicked.x && l.z === clicked.z && locs.includes(l.id));
    let bareAt = Infinity;
    await waitUntil(s, () => {
        if (held(g.id) > before || (st()?.inventory?.length ?? 0) >= 28) return true;
        bareAt = bare() ? Math.min(bareAt, s.tick()) : Infinity;
        return s.tick() - bareAt >= OWN_ORE_TICKS;
    }, { timeoutTicks });
    return held(g.id) <= before && bare();
}

async function stepMine(ctx: GatherCtx, g: Gather, at: Tile, before: number, offline: CoalOffline | null, passing = false): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const src = MINE_SOURCES[g.id]!, inv = st()?.inventory ?? [];
    const full = { error: `inventory full mining ${src.name}` };
    if (inv.length >= 28) return fullPack(ctx, full);
    if (!PICKAXES.some(id => inv.some((i: any) => i.id === id) || s.sdk.getEquipment().some((i: any) => i.id === id))) {
        return { error: `${src.name} needs a pickaxe in the pack` };
    }
    // Doric's ores in their order: six clay and four copper (mine.dbrow rock_exp 50 and 175, at 25x) lift Mining 1 to 15,
    // the iron rocks' level, so the iron comes last and a short level is the plan's order, not a wait.
    const mining = s.sdk.getSkill('Mining')?.level ?? 1;
    if (mining < src.level) return { error: `${src.name} needs Mining ${src.level}, have ${mining}` };
    const pickRock = () => {
        const all = (st()?.nearbyLocs ?? [])
            .filter((l: any) => src.locs.includes(l.id) && (l.optionsWithIndex ?? []).some((o: any) => /^mine$/i.test(o.text)));
        const reach = all.filter((l: any) => l.reachable !== false).sort((a: any, b: any) => a.distance - b.distance);
        return { rock: reach[0], total: all.length };
    };
    const initial = pickRock();
    let rock = initial.rock;
    if (!rock && initial.total) {
        console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, unreachable: initial.total })}`);
        return 'unreachable';
    }
    // A mined rock stands bare a while; the mine has several.
    if (!rock) {
        // coal_rock_table has a base respawn of 100 ticks. Every rock in sight is bare: a coal site on the way within
        // that wait comes first, and a settled wait offline only after confirmed ore and no such site.
        if (offline && g.id === 453) {
            if (offline.nextSite) {
                console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, held: before, depleted: true, next: offline.nextSite })}`);
                return 'depleted';
            }
        }
        if (passing) return 'break';
        if (LONG_ROCK_ORES.has(g.id)) return 'depleted';
        if (offline?.mined && g.id === 453) {
            const ask = offlineRespawnAsk({ waitTicks: COAL_RESPAWN_TICKS + RESPAWN_MARGIN_TICKS, rerunCostTicks: 25 });
            if (ask) return { error: `coal depleted held=${before} ${ask}` };
        }
        if (!await waitUntil(s, () => (st()?.nearbyLocs ?? []).some((l: any) => src.locs.includes(l.id)), { timeoutTicks: 60 })) return 'break';
        return 'continue';
    }
    const curInv = () => st()?.inventory ?? [];
    const hasKnifeKit = () => curInv().some((i: any) => i.id === KNIFE) && curInv().some((i: any) => i.id === NORMAL_LOGS);
    if (typeof s.direct === 'function' && hasKnifeKit()) {
        if (rock.distance > 2 && typeof s.bot.walkTo === 'function') {
            await s.bot.walkTo(rock.x, rock.z, 2);
            if (held(g.id) > before) {
                console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, held: held(g.id), target: ctx.targets.get(g.id) })}`);
                return 'wait';
            }
            const refreshed = pickRock();
            if (!refreshed.rock) return refreshed.total ? 'unreachable' : 'continue';
            rock = refreshed.rock;
        }
        const make1 = componentId('skill_multi3:make1_a');
        const start = s.tick();
        let nextCutTick = start;
        let taken = false;
        while (s.tick() - start < 30 && held(g.id) <= before) {
            // A bonus gem can occupy the last slot without depleting the rock.
            if (curInv().length >= 28) return fullPack(ctx, full);
            // When the server reports a delay, it will reject the whole reset batch.
            // Re-read the pack and rock on the next tick. A missed roll stays on the three-tick cycle.
            if (s.sdk.getState()?.player?.delayed === true) {
                await waitTicks(s, 1);
                continue;
            }
            const liveRock = (st()?.nearbyLocs ?? []).find((l: any) =>
                l.x === rock.x && l.z === rock.z && l.id === rock.id && (l.optionsWithIndex ?? []).some((o: any) => /^mine$/i.test(o.text)),
            );
            if (!liveRock) { taken = true; break; }
            const op = (liveRock.optionsWithIndex ?? []).find((o: any) => /^mine$/i.test(o.text));
            if (!op) break;
            const knife = curInv().find((i: any) => i.id === KNIFE);
            const log = curInv().find((i: any) => i.id === NORMAL_LOGS);
            if (!knife || !log) break;
            const winOpen = !!(st()?.dialog?.isOpen || st()?.modalOpen);
            const sentTick = s.tick();
            // PlayerOps.STAT_RANDOM reaches 256/256 at 48 for clay, copper and tin
            // (mine.dbrow 128,400) and at 63 for iron (96,350). Coal can still miss at 99.
            // get_ore_normal delays that award one tick. A gem replaces the roll immediately.
            const delayedOre = g.id === 440 ? mining >= 63 : mining >= 48 && (g.id === 434 || g.id === 436 || g.id === 438);
            const slots = curInv().length;
            // A distant rock can still be on the approach when the reset is due.
            const swung = () => s.sdk.getState()?.gameMessages?.some(m =>
                m.type === 0 && m.tick > sentTick && m.text === 'You swing your pick at the rock.');
            const actions: { type: string; [k: string]: unknown }[] = [];
            if (winOpen) actions.push({ type: 'closeModal', reason: 'SDK' });
            if (sentTick >= nextCutTick) {
                actions.push(
                    { type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK' },
                    { type: 'clickComponent', componentId: make1, reason: 'SDK' },
                );
                nextCutTick = sentTick + 3;
            }
            actions.push({ type: 'interactLoc', x: liveRock.x, z: liveRock.z, locId: liveRock.id, optionIndex: op.opIndex, reason: 'SDK' });
            const mineAt = actions.length - 1;
            // OpLocHandler refuses a rock that another player took in this tick before it clears the queued cut, and the cut
            // then takes the log. closeModal clears the weak queue after the packets of the tick and keeps the interaction.
            if (!winOpen && actions.length > 1) actions.push({ type: 'closeModal', reason: 'SDK' });
            const replies = await Promise.all(actions.map(a => s.direct!(a as any)));
            const mineReply: any = replies[mineAt];
            if (mineReply && mineReply.success === false && mineReply.reason === 'cant_reach') {
                console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, message: mineReply.message })}`);
                return 'unreachable';
            }
            const waitLeft = Math.min(delayedOre ? 4 : 3, Math.max(1, 30 - (s.tick() - start)));
            await waitUntil(
                s,
                () =>
                    held(g.id) > before
                    || (delayedOre && s.tick() >= nextCutTick && (curInv().length > slots || !swung()))
                    || curInv().length >= 28
                    || (s.tick() > sentTick && !!(st()?.dialog?.isOpen || st()?.modalOpen))
                    || !(st()?.nearbyLocs ?? []).some((l: any) => l.x === liveRock.x && l.z === liveRock.z && l.id === liveRock.id && (l.optionsWithIndex ?? []).some((o: any) => /^mine$/i.test(o.text))),
                { timeoutTicks: waitLeft },
            );
        }
        if (held(g.id) <= before && curInv().length >= 28) return fullPack(ctx, full);
        console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, held: held(g.id), target: ctx.targets.get(g.id), knife: true })}`);
        // The series sends no swing once it ends, so no ore can come: 'wait' held the gather loop 15 ticks for one
        // (route chain 50247987017 seed 7, Dragon Slayer coal). With no ore, the next series starts at once.
        return held(g.id) > before ? 'wait' : taken ? 'taken' : 'continue';
    }
    if (curInv().length >= 28) return fullPack(ctx, full);
    const r: any = await clickSource(ctx, rock, /^mine$/i);
    if (!r?.success && r?.reason === 'cant_reach') {
        console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, message: r.message })}`);
        return 'unreachable';
    }
    const taken = await sourceTaken(ctx, g, before, src.locs, rock, 30) && curInv().length < 28;
    if (held(g.id) <= before && curInv().length >= 28) return fullPack(ctx, full);
    console.log(`QUEST_SWEEP_MINE ${JSON.stringify({ item: g.id, at, held: held(g.id), target: ctx.targets.get(g.id), ...(taken ? { taken } : {}) })}`);
    return taken ? 'taken' : 'wait';
}

async function stepBurn(ctx: GatherCtx, g: Gather, before: number): Promise<StepOutcome> {
    const { s, st, held, here, walk } = ctx;
    const target = ctx.targets.get(g.id)!;
    const src = BURN_SOURCES[g.id]!, inv = st()?.inventory ?? [], tinder = inv.find((i: any) => i.id === TINDERBOX), logs = inv.find((i: any) => i.id === src.logs);
    if (!tinder || !logs) return { error: `${src.name} needs ${TINDERBOX} and ${src.logs} in the pack` };
    if (src.uses && !inv.some((i: any) => i.id === src.uses)) return { error: `${src.name} needs ${src.uses} in the pack` };
    const fireAt = here(), logsHeld = held(src.logs);
    await s.direct({ type: 'useItemOnItem', sourceSlot: tinder.slot, targetSlot: logs.slot, reason: 'SDK' });
    // The server swings the tinderbox again every four ticks until the fire catches; logs still held after 30 ticks mean
    // the tile takes no fire, and the next try stands two tiles west.
    if (!await waitUntil(s, () => held(src.logs) < logsHeld, { timeoutTicks: 30 })) {
        console.log(`QUEST_SWEEP_BURN ${JSON.stringify({ item: g.id, at: fireAt, lit: false })}`);
        await walk({ x: fireAt.x - 2, z: fireAt.z, level: fireAt.level });
        return 'continue';
    }
    const lit = s.tick();
    if (src.uses) {
        // The fire stands on the tile the logs were lit on; the item goes on it as soon as the loc shows. The logs leave the
        // pack when the first strike starts, and each strike lights with stat_random(firemaking, 64, 512) every four ticks
        // (skill_firemaking/scripts/firemaking.rs2): at Firemaking 1 a quarter of strikes catch, so the fire gets twenty.
        const fire = () => (st()?.nearbyLocs ?? []).find((l: any) => /^fire$/i.test(l.name) && Math.max(Math.abs(l.x - fireAt.x), Math.abs(l.z - fireAt.z)) <= 1);
        if (!await waitUntil(s, () => !!fire(), { timeoutTicks: 80 })) {
            console.log(`QUEST_SWEEP_BURN ${JSON.stringify({ item: g.id, at: fireAt, lit: true, fire: false })}`);
            return 'continue';
        }
        const item = (st()?.inventory ?? []).find((i: any) => i.id === src.uses);
        const r: any = await s.bot.useItemOnLoc(item, fire());
        await waitUntil(s, () => held(g.id) > before, { timeoutTicks: 15 });
        console.log(`QUEST_SWEEP_BURN ${JSON.stringify({ item: g.id, at: fireAt, lit: true, used: src.uses, ok: r?.success, held: held(g.id), target })}`);
        return 'continue';
    }
    // Each fire burns 100 to 199 ticks on its own, so every fire the target needs is lit before the wait for ashes. A
    // lit fire pushes the player off its tile (firemaking.rs2 push_player), and the next log goes down on the new tile
    // once the fire stands on the last log's own tile and the player is off it; a log dropped earlier stops the strike on
    // the last one, and an older fire beside that tile does not show that the last log caught.
    const fires: Tile[] = [fireAt];
    let lastLit = lit;
    const fireOn = (at: Tile) => (st()?.nearbyLocs ?? []).some((l: any) => /^fire$/i.test(l.name) && l.x === at.x && l.z === at.z);
    const caught = (at: Tile) => { const p = here(); return fireOn(at) && (p.x !== at.x || p.z !== at.z); };
    while (held(g.id) + fires.length < target) {
        if (!await waitUntil(s, () => caught(fires.at(-1)!), { timeoutTicks: 80 })) break;
        const inv2 = st()?.inventory ?? [], tinder2 = inv2.find((i: any) => i.id === TINDERBOX), logs2 = inv2.find((i: any) => i.id === src.logs);
        if (!tinder2 || !logs2) break;
        const at2 = here(), held2 = held(src.logs);
        await s.direct({ type: 'useItemOnItem', sourceSlot: tinder2.slot, targetSlot: logs2.slot, reason: 'SDK' });
        if (!await waitUntil(s, () => held(src.logs) < held2, { timeoutTicks: 30 })) break;
        fires.push(at2);
        lastLit = s.tick();
    }
    const ashes = () => (st()?.groundItems ?? []).filter((i: any) => i.id === g.id && i.distance <= 6 && canSessionLootGroundItem(s, i)).sort((a: any, b: any) => a.distance - b.distance)[0];
    let taken = 0;
    while (held(g.id) < target && taken < fires.length) {
        if (!await waitUntil(s, () => !!ashes(), { timeoutTicks: Math.max(1, FIRE_TICKS + 20 - (s.tick() - lastLit)) })) break;
        const had = held(g.id), pr: any = await s.bot.pickupItem(ashes());
        if (pr && pr.success === false) break;
        if (!await waitUntil(s, () => held(g.id) > had, { timeoutTicks: 15 })) break;
        taken++;
    }
    console.log(`QUEST_SWEEP_BURN ${JSON.stringify({ item: g.id, at: fireAt, fires: fires.length, lit: true, ashes: held(g.id) > before, ticks: s.tick() - lit, held: held(g.id), target })}`);
    return held(g.id) > before ? 'wait' : 'continue';
}

// The product button of a skill menu that a use opened: the dialog form (Make X / Make 10 / Make 5 / <product> per
// product) or the interface form. Null when no menu is open or none of its buttons names the product.
export function useMenuChoice(
    dialog: { isOpen?: boolean; options?: readonly { index: number; text: string }[] } | null | undefined,
    iface: { isOpen?: boolean; options?: readonly { text: string; componentId?: number }[] } | null | undefined,
    product: string,
): { kind: 'dialog'; index: number } | { kind: 'interface'; option: any } | null {
    if (iface?.isOpen && iface.options?.length) {
        const option = resolveInterfaceOption(iface.options as any, new RegExp(product, 'i'));
        if (option) return { kind: 'interface', option };
    }
    if (dialog?.isOpen && dialog.options?.length) {
        const target = resolveSkillDialogProduct(dialog.options as any, product);
        if (target && target.text.toLowerCase().includes(product.toLowerCase())) return { kind: 'dialog', index: target.index };
    }
    return null;
}

// A failed use that handed its container back (a burnt pie): empty it, then combine each remade product in turn
// from the spare raw inputs. An error names the step that did not hand its item over.
async function remakeUses(ctx: GatherCtx, refill: UseRefill): Promise<string | null> {
    const { s, st, held } = ctx;
    const slotOf = (id: number) => (st()?.inventory ?? []).find((i: any) => i.id === id);
    const burnt = slotOf(refill.burnt);
    if (!burnt) return `no ${refill.burnt} to empty`;
    const back = held(refill.back);
    await s.sdk.sendUseItem(burnt.slot, 1);
    if (!await waitUntil(s, () => held(refill.back) > back, { timeoutTicks: 5 })) return `emptying ${refill.burnt} gave no ${refill.back}`;
    for (const product of refill.remake) {
        const [a, b] = COMBINE_SOURCES[product]!, ia = slotOf(a), ib = slotOf(b), had = held(product);
        if (!ia || !ib) return `remaking ${product} needs ${a} and ${b} in the pack`;
        await s.direct({ type: 'useItemOnItem', sourceSlot: ia.slot, targetSlot: ib.slot, reason: 'SDK' });
        if (!await waitUntil(s, () => held(product) > had, { timeoutTicks: 5 })) return `combining ${a} and ${b} gave no ${product}`;
    }
    return null;
}

async function stepUse(ctx: GatherCtx, g: Gather, at: Tile, before: number): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const src = USE_SOURCES[g.id]!, loc = () => (st()?.nearbyLocs ?? []).find((l: any) => l.x === at.x && l.z === at.z && src.option.test((l.optionsWithIndex ?? []).map((o: any) => o.text).join('|')));
    const l0 = loc();
    if (!l0) return 'break';
    if (src.refill && src.uses.some(id => held(id) === 0) && held(src.refill.burnt) > 0) {
        const why = await remakeUses(ctx, src.refill);
        console.log(`QUEST_SWEEP_REMAKE ${JSON.stringify({ item: g.id, burnt: src.refill.burnt, ok: !why, why })}`);
        if (why) return { error: `${src.name}: ${why}` };
    }
    const burnt0 = src.refill ? held(src.refill.burnt) : 0;
    for (const id of src.uses) {
        const item = (st()?.inventory ?? []).find((i: any) => i.id === id);
        // A furnace takes the sand and the soda ash in one use (glass.rs2 smelt_glass): the product is in the pack.
        if (!item && held(g.id) > before) break;
        if (!item) return { error: `${src.name} needs ${id} in the pack` };
        let r: any = await s.bot.useItemOnLoc(item, l0);
        // A loc behind one or more shut doors (e.g. a two-door vestibule like East Ardougne market 2648,3297, or a
        // building whose door is 7 tiles away like Seers' Village 2715,3476): open distinct reachable doors up to 3
        // times, retrying the use after each; still out of reach, the next tile takes over at once.
        const triedDoors = new Set<string>();
        for (let d = 0; d < 3 && !r?.success && /cannot reach/i.test(r?.message ?? ''); d++) {
            console.log(`QUEST_SWEEP_USE ${JSON.stringify({ item: g.id, use: id, at, message: r?.message })}`);
            const opened = await openDoorTo(ctx, l0, () => loc()?.reachable === true, triedDoors);
            if (!opened) break;
            triedDoors.add(opened);
            r = await s.bot.useItemOnLoc(item, loc() ?? l0);
        }
        if (!r?.success && /cannot reach/i.test(r?.message ?? '')) return 'break';
        if (!r?.success) {
            console.log(`QUEST_SWEEP_USE ${JSON.stringify({ item: g.id, use: id, at, message: r?.message })}`);
            await waitTicks(s, 2);
            continue;
        }
        // Each use answers with message boxes; they are clicked away before the next use. A use that opens a skill menu
        // takes the source's product button once; the first option of that menu is another product.
        let chosen = false;
        for (let t = 0; t < 12; t++) {
            await waitTicks(s, 1);
            const dlg: any = s.sdk.getDialog();
            const menu = src.choice && !chosen ? useMenuChoice(dlg, st()?.interface, src.choice) : null;
            if (menu?.kind === 'dialog') { await s.sdk.sendClickDialog(menu.index); chosen = true; }
            else if (menu?.kind === 'interface') { await s.sdk.clickInterfaceOption(menu.option); chosen = true; }
            else if (src.choice && !chosen && (st()?.interface?.isOpen || (dlg?.options?.length ?? 0) > 1)) continue;
            // The product is in the pack and no box is open: the next use goes now. A sink fill is 1 tick (water_sources.rs2
            // fill_container_water), and the 4-tick floor below idled 3 ticks a bucket (route chain 50237482484, knights-sword).
            else if (held(g.id) > before && !dlg?.isOpen && !st()?.interface?.isOpen) break;
            else if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0);
            else if (t >= 3) break;
        }
    }
    // A burn ends the use at once: the next round remakes the use from the returned container.
    const burned = () => !!src.refill && held(src.refill.burnt) > burnt0;
    await waitUntil(s, () => held(g.id) > before || burned(), { timeoutTicks: 10 });
    console.log(`QUEST_SWEEP_USE ${JSON.stringify({ item: g.id, at, held: held(g.id), target: ctx.targets.get(g.id), ...(burned() ? { burnt: true } : {}) })}`);
    return burned() ? 'continue' : 'wait';
}

async function stepCombine(ctx: GatherCtx, g: Gather): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const [a, b] = COMBINE_SOURCES[g.id]!, inv = st()?.inventory ?? [], ia = inv.find((i: any) => i.id === a), ib = inv.find((i: any) => i.id === b);
    if (!ia || !ib) return { error: `combining ${g.id} needs ${a} and ${b} in the pack` };
    const before = held(g.id);
    await s.direct({ type: 'useItemOnItem', sourceSlot: ia.slot, targetSlot: ib.slot, reason: 'SDK' });
    // A recipe that opens a message box first (the doogle leaves on the sardine, quest_fluffs.rs2 opheldu) hands the
    // item over only once the box is continued; the dyes hand theirs over at once. A recipe with a menu (the four doughs)
    // takes its own option.
    const choice = COMBINE_CHOICE[g.id];
    const comp = COMBINE_COMPONENT[g.id];
    for (let t = 0; t < 12 && held(g.id) <= before; t++) {
        await waitTicks(s, 1);
        const dlg: any = s.sdk.getDialog();
        const option = choice ? (dlg?.options ?? []).find((o: any) => choice.test(o.text)) : undefined;
        if (dlg?.isOpen && comp) await s.sdk.sendClickComponent(componentId(comp));
        else if (dlg?.isOpen && option) await s.sdk.sendClickDialog(option.index);
        else if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0);
    }
    if (s.sdk.getDialog()?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
    return 'wait';
}

async function stepIdentify(ctx: GatherCtx, g: Gather, before: number): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const src = IDENTIFY_SOURCES[g.id]!;
    const herb = (st()?.inventory ?? []).find((i: any) => i.id === src.from);
    if (!herb) return { error: `identifying ${g.id} needs ${src.from} in the pack` };
    await s.sdk.sendUseItem(herb.slot, 1);
    await waitUntil(s, () => held(g.id) > before, { timeoutTicks: 6 });
    return held(g.id) > before ? 'wait' : 'continue';
}

export async function climbDownToGround(s: Session, st: () => any, here: () => Tile): Promise<void> {
    for (let i = 0; i < 3 && here().level > 0; i++) {
        const lvl = here().level;
        const down = (st()?.nearbyLocs ?? [])
            .filter((l: any) => (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)))
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!down) break;
        // An anchor click can strand the player on a blocked corner of a wide staircase.
        // Use the mapped approach and landing when the visible option identifies one descent.
        const op = down.optionsWithIndex.find((o: any) => /climb-down/i.test(o.text)).opIndex;
        const routes = loadTransports().filter(t => t.from.level === lvl && down.level === lvl &&
            t.from.x === down.x && t.from.z === down.z && t.interaction?.id === down.id &&
            t.option === `op${op}` && t.to.level < lvl && !t.entry && !t.unplaced);
        if (routes.length === 1) {
            const t = routes[0]!;
            const result = await walkRoute(s, [{ ...t, kind: 'transport', loc: t.locName, at: t.from }],
                { maxRetriesPerLeg: 1, legTimeoutTicks: 30 });
            if (!result.ok || here().level >= lvl) break;
            continue;
        }
        await s.bot.interactLoc(down, /climb-down/i);
        await waitUntil(s, () => here().level < lvl, { timeoutTicks: 30 });
    }
}

async function stepPick(ctx: GatherCtx, g: Gather, before: number, missed: Set<string>): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const src = PICK_SOURCES[g.id]!;
    const plants = (st()?.nearbyLocs ?? []).filter((l: any) => l.id === src.loc &&
        (l.optionsWithIndex ?? []).some((o: any) => src.option.test(o.text)));
    const plant = plants.filter((l: any) => l.reachable !== false && !missed.has(`${l.x},${l.z}`))
        .sort((a: any, b: any) => a.distance - b.distance)[0];
    // A picked plant stands again after 50 ticks; the field has several.
    if (!plant) {
        if (plants.length || missed.size) return 'break';
        if (!await waitUntil(s, () => (st()?.nearbyLocs ?? []).some((l: any) => l.id === src.loc), { timeoutTicks: 60 })) return 'break';
        return 'continue';
    }
    const op = plant.optionsWithIndex.find((o: any) => src.option.test(o.text));
    const reply = await s.sdk.sendInteractLoc(plant.x, plant.z, plant.id, op.opIndex);
    const ticks = 3 + Math.ceil(plant.distance / 2);
    if (!reply.success || !await waitUntil(s, () => held(g.id) > before, { timeoutTicks: ticks })) {
        missed.add(`${plant.x},${plant.z}`);
    } else missed.clear();
    return 'continue';
}

/**
 * Talks to an NPC that can walk away. The server keeps its first route while the route ends within one tile of the NPC
 * (Player.ts naivePathToTarget), so an NPC that steps can leave the player still and the page never opens. Each new click
 * takes a new route to the NPC's present tile. Null when a page is open or `done` holds, else the last failure text.
 */
export async function talkToWalking(s: Session, npc: any, done: () => boolean = () => false): Promise<string | null> {
    let target = npc;
    for (let attempt = 0; ; attempt++) {
        const talked = await s.bot.talkTo(target);
        if (done() || talked?.success || s.sdk.getDialog()?.isOpen) return null;
        const fresh = ((s.sdk.getState() as any)?.nearbyNpcs ?? []).find((n: any) => n.id === npc.id && n.index === npc.index);
        if (talked?.message !== 'Dialog did not open' || !fresh || fresh.reachable === false || attempt === 2) return talked?.message ?? '';
        target = fresh;
    }
}

async function stepNpc(ctx: GatherCtx, g: Gather, before: number): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    const r = NPC_SOURCES[g.id]!, have = (id: number) => held(id);
    const short = r.needs.find(n => have(n.id) < n.count);
    if (short) return { error: `${r.name} needs ${short.count} of ${short.id} for ${g.id}, pack has ${have(short.id)}` };
    if (have(995) < r.coins) return { error: `${r.name} needs ${r.coins} coins for ${g.id}` };
    const npc = (st()?.nearbyNpcs ?? []).filter((n: any) => n.id === r.npc).sort((a: any, b: any) => a.distance - b.distance)[0];
    if (!npc) return { error: `${r.name} not in sight at ${r.tile.x},${r.tile.z}` };
    // An NPC indoors behind a shut door (Ned's house in Draynor) has no route: the shut door nearest it opens first.
    if (npc.reachable === false) await openDoorTo(ctx, npc, () => (st()?.nearbyNpcs ?? []).some((n: any) => n.id === r.npc && n.reachable !== false));
    const refusal = await talkToWalking(s, npc, () => held(g.id) > before);
    if (held(g.id) > before) return 'continue';
    if (refusal !== null) return { error: `${r.name} did not talk: ${refusal}` };
    // One dialogue page per tick: the next choice when its option shows, else continue, until the item arrives. The page
    // just clicked can stay on screen a tick before the server's next page arrives, so a page that repeats the one
    // clicked waits, a menu shown again (an earlier choice) is clicked again, and an option page that matches no
    // choice is a failure only when it stays five ticks.
    let next = 0, clicked = '', stale = 0;
    for (let t = 0; t < 60 && held(g.id) < before + r.yields; t++) {
        const dlg: any = s.sdk.getDialog();
        if (r.button && s.sdk.getState()?.interface?.isOpen) await s.sdk.sendClickComponent(componentId(r.button));
        else if (dlg?.isOpen && !dlg.isWaiting) {
            const opts: any[] = dlg.options ?? [], sig = opts.map(o => o.text).join(' | ');
            const idx = sig && sig === clicked ? undefined : [next, ...Array.from({ length: next }, (_, i) => next - 1 - i)].find(i => i < r.choices.length && opts.some(o => r.choices[i]!.test(o.text)));
            if (idx !== undefined) { await s.sdk.clickDialogByText(r.choices[idx]!); next = idx + 1; clicked = sig; stale = 0; }
            else if (opts.length && !opts.some(o => /click here to continue/i.test(o.text)) && next < r.choices.length) { if (++stale > 5) return { error: `${r.name}: no option for ${r.choices[next]} among ${sig}` }; }
            else { await s.sdk.sendClickDialog(0); clicked = ''; stale = 0; }
        }
        await waitTicks(s, 1);
    }
    console.log(`QUEST_SWEEP_NPC ${JSON.stringify({ item: g.id, npc: r.name, held: held(g.id), coins: have(995) })}`);
    return 'wait';
}

// The server shows an NPC only within 15 tiles (BuildArea.PREFERRED_VIEW_DISTANCE). When no free animal is in view after
// a kill, the next pack is the nearest spawn of the same source out of view and at most KILL_PACK_TILES away: the Tai
// Bwo Wannai chickens spawn at 2780,3064 and 2808,3067, and a sweep that waited at 2790,3064 stood 23 ticks for a chicken
// that was 21 tiles east (route chain 50298528624 seed 7, shilo-village). Goblin Village keeps its two measured packs in
// m46_54. A move is made once per kill, so a failed walk never bounces between packs. Bench: extra:jungle-zombiequeen-bone-kills.
export const KILL_PACK_TILES = 40;
export function nextKillPack(item: number, here: Tile, kills: number, switchedAt: number): Tile | undefined {
    if (kills <= switchedAt) return;
    if (item === 288 && here.level === 0 && here.x >= 2944 && here.x <= 2968 && here.z >= 3474 && here.z <= 3520)
        return here.z >= 3495 ? {x:2953,z:3484,level:0} : {x:2955,z:3501,level:0};
    const d = (t: Tile) => Math.max(Math.abs(t.x - here.x), Math.abs(t.z - here.z));
    const t = killSpawns(item).filter(t => t.level === here.level && d(t) > 15 && d(t) <= KILL_PACK_TILES).sort((a, b) => d(a) - d(b))[0];
    return t && { x: t.x, z: t.z, level: t.level };
}

// The kill NPC that fights the player, nearest first. Outside a multi-combat area the game refuses an attack on another
// NPC for 8 ticks after an NPC hits the player: "I'm already under attack!" (player_combat.rs2:108). Its own `inCombat`
// is true, so the free-NPC rule never takes it.
export function killTarget(st: any, ids: readonly number[], selfSlot: unknown): any | undefined {
    return (st?.nearbyNpcs ?? [])
        .filter((n: any) => ids.includes(n.id) && n.distance <= 15 && n.reachable !== false && !npcDead(n, st) && targetsMe(st, n, selfSlot))
        .sort((a: any, b: any) => a.distance - b.distance)[0];
}

// Ticks with no sign of the fight (no hit on the target, and the player's combat target is another) before the fight
// is left: a refused attack ("I'm already under attack!") can show the target for one tick, so bot.attack reports
// success, and the fight then waited its whole 150-tick bound (bench extra:goblin-mail-3-village, ticks 5 to 157).
// The slowest melee or ranged weapon swings every 7 ticks.
export const KILL_STALE_TICKS = 8;

async function stepKill(ctx: GatherCtx, g: Gather, tally: { kills: number; drops: number; idle: number; fights: number; switchedAt: number; lost?: number }): Promise<StepOutcome> {
    const { s, st, held, here, gathers, targets, blockedGround, groundKey } = ctx;
    // The nearest free one in sight; its drop lands on its tile when it dies, and another player's kill drops nothing for us.
    const ids = KILL_SOURCES[g.id]!.npcs, wanted = sharedDrops(gathers, g, held, targets), heldAll = () => wanted.reduce((n, id) => n + held(id), 0);
    const allLying = () => (st()?.groundItems ?? []).filter((i: any) => wanted.includes(i.id) && i.distance <= 12).sort((a: any, b: any) => a.distance - b.distance);
    const lying = () => allLying().filter((i: any) => canSessionLootGroundItem(s, i) && !blockedGround.has(groundKey(i)));
    // A drop already on the ground (an earlier own kill) is taken before the next fight, while unowned or blocked
    // drops are skipped immediately so the fight proceeds without spinning on pickupItem.
    const pick = lying()[0];
    if (pick) {
        const was = heldAll();
        await nearInPickedRoom(s, pick);
        const r: any = await s.bot.pickupItem(pick);
        if (r && r.success === false && (isOwnKillLootBlockedResult(r) || r.reason === 'cant_reach' || r.reason === 'item_not_found')) {
            if (r.reason !== 'item_not_found') blockedGround.add(groundKey(pick));
            return 'continue';
        }
        await waitUntil(s, () => heldAll() > was, { timeoutTicks: 15 });
        if (heldAll() <= was) blockedGround.add(groundKey(pick));
        return 'continue';
    }
    // An animal behind a fence has no route (`reachable` false): the attack is never sent and the fight waits it out
    // (900 idle ticks beside the chickens at 3198,3355 on a strict Demon Slayer run).
    const free = (n: any) => ids.includes(n.id) && !n.inCombat && n.distance <= KILL_VIEW_TILES && n.reachable !== false && !npcDead(n, st());
    const npc = killTarget(st(), ids, (s.client as { selfSlot?: unknown } | undefined)?.selfSlot)
        ?? (st()?.nearbyNpcs ?? []).filter(free).sort((a: any, b: any) => Number(a.index === tally.lost) - Number(b.index === tally.lost) || a.distance - b.distance)[0];
    tally.lost = undefined;
    // A source that has given a kill is worth its respawn (goblins return within about 50 ticks); one that shows no free
    // animal at all is left after 30. When matching targets stand behind a locked barrier (Champions' Guild coop) with no
    // reachable animal after opening any adjacent door, skip the cluster immediately instead of idling across every spawn.
    if (!npc) {
        const blocked = (st()?.nearbyNpcs ?? []).filter((n: any) => ids.includes(n.id) && !n.inCombat && n.distance <= 15);
        const anyReachable = (st()?.nearbyNpcs ?? []).some((n: any) => ids.includes(n.id) && n.distance <= 15 && n.reachable !== false);
        if (tally.fights === 0 && tally.kills === 0 && blocked.length > 0 && !anyReachable) {
            await openDoorTo(ctx, blocked[0], () => (st()?.nearbyNpcs ?? []).some(free));
            if (!(st()?.nearbyNpcs ?? []).some(free)) {
                console.log(`QUEST_SWEEP_KILL_UNREACHABLE ${JSON.stringify({ item: g.id, count: blocked.length })}`);
                return 'unreachable';
            }
            return 'continue';
        }
        // A kill counts at the lethal hit and its drop lands when the animal leaves: no pack move while one is dying in view.
        const dyingInView = () => (st()?.nearbyNpcs ?? []).some((n: any) => ids.includes(n.id) && n.distance <= 15 && npcDead(n, st()));
        const dying = dyingInView();
        // A series priced by its place stays there: its spawns are the ones that the price counts.
        const other = dying || KILL_SOURCES[g.id]!.series ? undefined : nextKillPack(g.id, here(), tally.kills, tally.switchedAt);
        if (other) {
            tally.switchedAt = tally.kills;
            const moved = await s.direct({ type: 'walkTo', x: other.x, z: other.z, running: true, reason: 'SDK' });
            if ((moved as {success?: boolean} | undefined)?.success && await waitUntil(s, () => (st()?.nearbyNpcs ?? []).some(free) || lying().length > 0 ||
                cheb(here(), other) <= 1, {timeoutTicks: 16})) return 'continue';
        }
        const t0 = s.tick(), found = await waitUntil(s, () => (st()?.nearbyNpcs ?? []).some(free) || lying().length > 0 || (dying && !dyingInView()), { timeoutTicks: tally.kills ? 100 : KILL_EMPTY_WAIT_TICKS });
        tally.idle += s.tick() - t0;
        if (!found) return 'break';
        return 'continue';
    }
    // A ranged kill wields the bow and the arrows from the pack first; without them in the pack the fight is not taken.
    if (g.kit === 'ranged') {
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        const kit = rangedKit([...(st()?.inventory ?? []), ...s.sdk.getEquipment()], s.sdk.getSkill('Ranged')?.baseLevel, 1);
        if (!kit) return { error: `ranged kill of ${npc.name} needs a bow with matching arrows` };
        for (const id of [kit.bow, kit.arrows]) {
            if (worn().includes(id)) continue;
            const item = (st()?.inventory ?? []).find((i: any) => i.id === id);
            if (!item) return { error: `ranged kill of ${npc.name} missing item ${id}` };
            await s.bot.equipItem(item);
            if (!await waitUntil(s, () => worn().includes(id), { timeoutTicks: 5 })) return { error: `could not equip ${id} for ${npc.name}` };
        }
    }
    // A melee kill wields its weapon from the pack. Bare hands at Strength 99 took about 3.5 hits (13.7 ticks) for each
    // Goblin Village goblin (route chain 50221659778 seed 7: 53 fights in 724 ticks, nothing worn).
    if (g.kit === undefined && g.weapon !== undefined) {
        const worn = () => s.sdk.getEquipment().some((i: any) => i.id === g.weapon);
        const item = worn() ? undefined : (st()?.inventory ?? []).find((i: any) => i.id === g.weapon);
        if (item) {
            await s.bot.equipItem(item);
            await waitUntil(s, worn, { timeoutTicks: 5 });
        }
    }
    // A magic kill wields the staff from the pack and casts the strongest strike the pack's runes allow at the target
    // every five ticks (the cast rate, player_magic.rs2) until it dies or drops; without the runes the fight is not taken.
    let spell: MagicKit | null = null;
    if (g.kit === 'magic') {
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        const magic = st()?.skills?.find((k: any) => k.name === 'Magic')?.baseLevel ?? 1;
        spell = magicKit([...(st()?.inventory ?? []), ...s.sdk.getEquipment()].map((i: any) => ({ id: i.id, count: i.count })), magic, Math.max(1, castsPerKill(g.id, 8, magic)));
        if (!spell) return { error: `magic kill of ${npc.name} needs a strike spell's runes in the pack` };
        const staff = spell.staff === undefined ? undefined : (st()?.inventory ?? []).find((i: any) => i.id === spell!.staff);
        if (staff && !worn().includes(spell.staff!)) {
            await s.bot.equipItem(staff);
            await waitUntil(s, () => worn().includes(spell!.staff!), { timeoutTicks: 5 });
        }
    }
    const seen = new Map<string, number>();
    for (const i of allLying()) seen.set(`${i.x},${i.z}`, (seen.get(`${i.x},${i.z}`) ?? 0) + 1);
    // Rev 289 chaos_druid.rs2 adds bones and rolls the herb in the same turn.
    // A new drop at the last observed kill tile settles an otherwise empty roll.
    const druid = npc.id === 181 && g.id === 207;
    const bones = () => (st()?.groundItems ?? []).filter((i: any) => i.id === 526);
    const priorBones = druid ? bones() : [];
    const level = here().level;
    let lastTile = npc;
    const atKill = (i: { x: number; z: number }) =>
        i.x === (lastTile.tileX ?? lastTile.x) && i.z === (lastTile.tileZ ?? lastTile.z);
    const cast = () => s.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: componentId(spell!.component), reason: 'SDK' });
    if (!spell) await nearInPickedRoom(s, npc);
    // The server refuses an attack on an animal that another player hit in the last 8 ticks.
    const refused = gameTextWatch(() => st()?.gameMessages, /someone else is fighting that/i);
    const r: any = spell ? await cast() : await s.bot.attack(npc);
    if (!r?.success) {
        tally.lost = npc.index;
        await waitTicks(s, refused() ? 1 : 2);
        return 'continue';
    }
    tally.fights++;
    const currentTarget = () => st()?.nearbyNpcs?.find((n: any) => n.index === npc.index && n.id === npc.id);
    const gone = () => {
        const current = currentTarget();
        if (current) lastTile = current;
        return !current;
    };
    const drop = () => {
        const now = new Map<string, number>();
        for (const i of allLying()) now.set(`${i.x},${i.z}`, (now.get(`${i.x},${i.z}`) ?? 0) + 1);
        return allLying().find((i: any) => (now.get(`${i.x},${i.z}`) ?? 0) > (seen.get(`${i.x},${i.z}`) ?? 0) && canSessionLootGroundItem(s, i));
    };
    // A fight that reaches the hitpoint floor is abandoned: the bot walks away and the sweep fails short of the item.
    const hp = () => st()?.skills?.find((k: any) => k.name === 'Hitpoints'), floor = Math.max(5, Math.ceil((hp()?.baseLevel ?? 10) * 0.25)), low = () => (hp()?.level ?? 99) <= floor;
    // The lethal hit shows hp 0 two or three ticks before the NPC leaves (npc_death.rs2: arrive delay, death
    // animation, npc_delay(1), npc_del), and its drop lands as it leaves.
    // A Chaos druid waits for its removal: its empty herb roll is settled by the bones it leaves (settled, below).
    const dying = () => { const current = currentTarget(); return !druid && !!current && npcDead(current, st()); };
    // A sign of the fight: the player targets the NPC, moves toward it, or the NPC's health or last hit changes.
    const sign = () => {
        const p = st()?.player, c = currentTarget();
        return `${p?.combat?.targetType === 'npc' && p.combat.targetIndex === npc.index}:${p?.worldX},${p?.worldZ}:${c?.hp}:${c?.lastCombatTick}`;
    };
    let lastSign = sign(), signAt = s.tick();
    const stale = () => {
        const now = sign();
        // The client can keep the target selected behind an obstacle. Only renew a
        // stationary lock without a hit when the NPC is actually fighting us.
        if (now !== lastSign || (now.startsWith('true') && targetsMe(st(), currentTarget(), (s.client as { selfSlot?: unknown } | undefined)?.selfSlot))) {
            lastSign = now;
            signAt = s.tick();
        }
        return !spell && s.tick() - signAt > KILL_STALE_TICKS;
    };
    // The other player's hits change the animal's health, so stale() stays false until that player has killed it: a live
    // run stood 10 to 40 ticks beside free druids after each lost race.
    const lost = () => {
        const c = currentTarget();
        return refused() && !!c && !targetsMe(st(), c, (s.client as { selfSlot?: unknown } | undefined)?.selfSlot);
    };
    const finished = () => gone() || dying() || !!drop() || low();
    const interrupted = () => finished() || isAnyWindowOpen(st()) || stale() || lost();
    const end = s.tick() + 150;
    let resumed = false;
    while (!finished() && s.tick() < end) {
        await waitUntil(s, interrupted, { timeoutTicks: Math.min(spell ? 5 : 150, end - s.tick()) });
        if (lost()) {
            tally.fights--;
            tally.lost = npc.index;
            return 'continue';
        }
        if (finished() || s.tick() >= end) break;
        if (stale() && !isAnyWindowOpen(st())) {
            tally.lost = npc.index;
            return 'continue';
        }
        if (isAnyWindowOpen(st())) {
            if (isServiceWindowOpen(st())) return { error: 'service window blocks kill gather' };
            if (resumed) return 'continue';
            await s.bot.dismissBlockingUI();
            if (finished()) break;
            if (isAnyWindowOpen(st())) return { error: 'window blocks kill gather' };
            const current = currentTarget();
            // A lethal hit can open a level banner before the NPC disappears and its loot arrives.
            // Use the same bounded drop check as a normal kill before picking another target.
            if (!current || current.hp === 0) break;
            if (current.reachable === false) return 'continue';
            resumed = true;
            if (spell) await cast();
            else if (st()?.player?.combat?.targetIndex !== npc.index && !current.inCombat) await s.bot.attack(current);
        } else if (spell) await cast();
        else break;
    }
    if (low()) {
        const p = here(), dx = Math.sign(p.x - npc.x) || 1, dz = Math.sign(p.z - npc.z);
        await s.direct({ type: 'walkTo', x: p.x + dx * 20, z: p.z + dz * 20, running: true, reason: 'SDK' });
        await waitUntil(s, () => !(st()?.player?.combat?.inCombat), { timeoutTicks: 40 });
        return { error: `kill of ${npc.name} abandoned at ${hp()?.level} of ${hp()?.baseLevel} hitpoints` };
    }
    // The drop lands as the animal leaves; a kill without one (118 of 128 village goblins) moves on after three ticks.
    const disappeared = gone();
    if (disappeared || dying()) tally.kills++;
    // At the lethal hit the next fight starts at once. The drop lands during it: the fight's drop check (`seen` is
    // taken before the attack) or the next round's pickup takes it. The last fight of the budget still waits for it.
    if (!disappeared && dying() && !drop() && tally.fights < killAttempts(g.id, g.count)) return 'continue';
    const settled = () => {
        if (!druid || !disappeared || here().level !== level) return false;
        const pile = bones().filter(atKill);
        return pile.length > priorBones.filter(atKill).length && pile.some((i: any) => canSessionLootGroundItem(s, i));
    };
    await waitUntil(s, () => !!drop() || settled(), { timeoutTicks: disappeared ? 3 : 6 });
    const got = drop();
    if (!got) return 'continue';
    tally.drops++;
    await nearInPickedRoom(s, got);
    const pr: any = await s.bot.pickupItem(got);
    if (pr && pr.success === false && (isOwnKillLootBlockedResult(pr) || pr.reason === 'cant_reach')) {
        blockedGround.add(groundKey(got));
        return 'continue';
    }
    console.log(`QUEST_SWEEP_KILL ${JSON.stringify({ item: g.id, drop: got.id, npc: npc.name, at: { x: npc.x, z: npc.z }, held: held(g.id) })}`);
    return 'wait';
}

async function stepMilk(ctx: GatherCtx, before: number): Promise<StepOutcome> {
    const { s, st, held } = ctx;
    if (!await waitUntil(s, () => (st()?.nearbyNpcs ?? []).some((n: any) => COWS.includes(n.id)), { timeoutTicks: 20 })) return 'break';
    const cow = (st()?.nearbyNpcs ?? []).filter((n: any) => COWS.includes(n.id)).sort((a: any, b: any) => a.distance - b.distance)[0];
    const bucket = (st()?.inventory ?? []).find((i: any) => i.id === BUCKET);
    if (!bucket) return { error: `milk needs an empty bucket (${BUCKET})` };
    const buckets = held(BUCKET);
    await s.bot.useItemOnNpc(bucket, cow);
    // The server exchanges one empty bucket for one milk. Wait for both observations before using another bucket.
    if (await waitUntil(s, () => held(MILK) === before + 1 && held(BUCKET) === buckets - 1, { timeoutTicks: 15 })) return 'continue';
    if (held(MILK) !== before || held(BUCKET) !== buckets) return { error: 'milk conversion unconfirmed: need one milk credit and one empty bucket debit' };
    return 'continue';
}

async function stepLoc(ctx: GatherCtx, g: Gather): Promise<StepOutcome> {
    const { s, st } = ctx;
    const src = LOC_SOURCES[g.id]!, ops = (l: any) => (l.optionsWithIndex ?? []).map((o: any) => o.text as string);
    const loc = () => (st()?.nearbyLocs ?? []).filter((l: any) => l.x === src.tile.x && l.z === src.tile.z).find((l: any) => ops(l).some((o: string) => src.open.test(o) || src.take.test(o)));
    const l0 = loc();
    if (!l0) return 'break';
    if (ops(l0).some((o: string) => src.open.test(o))) {
        await s.bot.interactLoc(l0, src.open);
        await waitUntil(s, () => !!loc() && ops(loc()).some((o: string) => src.take.test(o)), { timeoutTicks: 10 });
    }
    const l1 = loc();
    if (l1 && ops(l1).some((o: string) => src.take.test(o))) await s.bot.interactLoc(l1, src.take);
    return 'wait';
}

// The shut door nearest a target with no route opens first, when it is within 6 tiles of the target. The wait ends when
// the target has a route or the door offers "Open" no more: an item on a table never has a route of its own (the
// ground item's reachable flag asks for its tile), and the take reaches it from the next tile.
const DOOR_OPEN_RADIUS = 8;

async function openDoorTo(
    ctx: GatherCtx,
    target: { x: number; z: number },
    open: () => boolean,
    skip?: ReadonlySet<string>,
): Promise<string | null> {
    const { s, st } = ctx;
    const near = (l: any) => Math.max(Math.abs(l.x - target.x), Math.abs(l.z - target.z));
    const door = (st()?.nearbyLocs ?? [])
        .filter((l: any) => /door/i.test(l.name ?? '') && l.reachable !== false && !skip?.has(`${l.x},${l.z}`) && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)))
        .sort((a: any, b: any) => near(a) - near(b))[0];
    if (!door || near(door) > DOOR_OPEN_RADIUS) return null;
    const shut = () => (st()?.nearbyLocs ?? []).some((l: any) => l.x === door.x && l.z === door.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
    await s.bot.interactLoc(door, /^open$/i);
    await waitUntil(s, () => open() || !shut(), { timeoutTicks: 15 });
    return `${door.x},${door.z}`;
}

// Steps onto an opened door tile from outside, or one orthogonal tile inside toward `target` when already in the doorway.
// Prevents table spawns behind a wall (e.g. Aggie's tomato 3085,3261 behind door 3088,3258) from triggering
// pickupItem's distance<=2 shortcut across the wall after opening the door from outside.
export function doorThresholdStep(
    here: { x: number; z: number },
    door: { x: number; z: number },
    target: { x: number; z: number },
): { x: number; z: number } {
    if (here.x !== door.x || here.z !== door.z) return { x: door.x, z: door.z };
    const dx = target.x - door.x, dz = target.z - door.z;
    if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) return { x: door.x + Math.sign(dx), z: door.z };
    if (dz !== 0) return { x: door.x, z: door.z + Math.sign(dz) };
    return { x: door.x, z: door.z };
}

async function openAndEnterDoorTo(
    ctx: GatherCtx,
    target: { x: number; z: number },
    open: () => boolean,
    skip?: ReadonlySet<string>,
): Promise<string | null> {
    const key = await openDoorTo(ctx, target, open, skip);
    if (!key) return null;
    const [dx, dz] = key.split(',').map(Number);
    const stillShut = (ctx.st()?.nearbyLocs ?? []).some((l: any) => l.x === dx && l.z === dz && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
    if (!stillShut && !open() && typeof ctx.s.bot.walkTo === 'function') {
        const step = doorThresholdStep(ctx.here(), { x: dx!, z: dz! }, target);
        try { await ctx.s.bot.walkTo(step.x, step.z, 0); } catch { /* pickupItem still runs */ }
    }
    return key;
}

/**
 * Whether a gather past its needed count can take a spare without more travel or waiting: a spawn decides by what is in
 * view (stepSpawn), a use, combine or identify by its inputs in the pack. A kill, mine, chop, pick or NPC trade costs
 * ticks for each unit, so it stops at the needed count.
 */
export function spareOnHand(g: Pick<Gather, 'id' | 'how'>, held: (id: number) => number): boolean {
    if (g.how === 'spawn') return true;
    if (g.how === 'use') return USE_SOURCES[g.id]!.uses.every(id => held(id) > 0);
    if (g.how === 'combine') return COMBINE_SOURCES[g.id]!.every(id => held(id) > 0);
    if (g.how === 'identify') return held(IDENTIFY_SOURCES[g.id]!.from) > 0;
    return false;
}

const SPAWN_WAIT_TICKS = 100;
const SPAWN_VIEW_TILES = 10;
const NO_SPACE = /enough inventory space/i;

/** One pickup at a spawn. The server refuses each pickup of a full pack, so a full pack ends the gather before the try. */
async function stepSpawn(ctx: GatherCtx, g: Gather, at: Tile, offlineRespawn: boolean, onArrival: number, rotate: boolean, floor = Infinity): Promise<StepOutcome> {
    const { st, held } = ctx;
    if (!canFitGroundItem(st(), { id: g.id })) {
        // Only the spares lack a slot.
        if (held(g.id) >= floor) return 'break';
        // One row of one item can be a stack with room, until the server refuses it for space.
        const rows = (st()?.inventory ?? []).filter((i: any) => i.id === g.id).length;
        if (rows !== 1 || ctx.noStack.has(g.id)) return fullPack(ctx, { error: `pack full: no slot for item ${g.id} (spawn)` });
    }
    const before = held(g.id), messages = messageCursor(st()?.gameMessages);
    const outcome = await takeSpawn(ctx, g, at, offlineRespawn, onArrival, rotate, floor);
    const answers = gameText<MessageLike>(messages.next(st()?.gameMessages));
    if (held(g.id) <= before && answers.length) {
        const last = answers.at(-1)!.text ?? '';
        if (ctx.lastText.get(g.id) !== last) console.log(`QUEST_SWEEP_SPAWN_MISSED ${JSON.stringify({ item: g.id, lastText: last })}`);
        ctx.lastText.set(g.id, last);
        if (answers.some(m => NO_SPACE.test(m.text ?? ''))) ctx.noStack.add(g.id);
    }
    return outcome;
}

async function takeSpawn(ctx: GatherCtx, g: Gather, at: Tile, offlineRespawn: boolean, onArrival: number, rotate: boolean, floor: number): Promise<StepOutcome> {
    const { s, st, blockedGround, groundKey } = ctx;
    const candidate = (i: any) => i.id === g.id && canSessionLootGroundItem(s, i) && !blockedGround.has(groundKey(i));
    const available = () => (st()?.groundItems ?? []).some((i: any) => candidate(i) && i.distance <= SPAWN_VIEW_TILES);
    // A spare is the one in view: no respawn wait online or offline for it.
    if (ctx.held(g.id) >= floor && !available()) return 'break';
    if (rotate && ctx.held(g.id) > onArrival && !available()) return 'break';
    if (offlineRespawn && ctx.held(g.id) > onArrival && !available()) {
        const ask = offlineRespawnAsk({ waitTicks: SPAWN_WAIT_TICKS + RESPAWN_MARGIN_TICKS, rerunCostTicks: 25 });
        if (ask) return { error: `spawn depleted item=${g.id} held=${ctx.held(g.id)} ${ask}` };
    }
    // The contested race (gather/respawn-race.ts): the take leaves in the tick callback that shows the item, and the
    // bot waits on the spawn tile due back soonest. A window, a tile with no route or a session with no direct channel
    // falls through to the slower path below.
    if (typeof s.direct === 'function') {
        const key = `${g.id}:${at.x},${at.z},${at.level}`;
        let spot = ctx.spotters.get(key);
        if (!spot) {
            const tiles = spawnsByDistance(g.id, at).filter(t => t.level === at.level && cheb(t, at) <= SPAWN_VIEW_TILES);
            spot = { tiles, spotter: objSpotter(g.id, tiles) };
            ctx.spotters.set(key, spot);
        }
        const raced = await raceObjTake(s, {
            items: state => (state?.groundItems ?? []).filter((i: any) => candidate(i) && i.distance <= SPAWN_VIEW_TILES),
            held: state => count((state?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), g.id),
            sendable: (item, state) => item.reachable !== false && !isAnyWindowOpen(state),
            timeoutTicks: SPAWN_WAIT_TICKS,
            spotter: spot.spotter,
            tiles: spot.tiles,
        });
        if (raced.kind === 'timeout') return 'break';
        if (raced.kind === 'taken' || raced.kind === 'lost') {
            if (raced.kind === 'lost') console.log(`QUEST_SWEEP_SPAWN_LOST ${JSON.stringify({ item: g.id, at: { x: raced.item.x, z: raced.item.z }, sentTick: raced.sentTick })}`);
            return 'continue';
        }
        if (raced.kind === 'refused') {
            if (isOwnKillLootBlockedResult(raced.reply)) blockedGround.add(groundKey(raced.item));
            return 'continue';
        }
    }
    if (!await waitUntil(s, available, { timeoutTicks: SPAWN_WAIT_TICKS })) return 'break';
    const item = (st()?.groundItems ?? []).filter(candidate).sort((a: any, b: any) => a.distance - b.distance)[0];
    if (!item) return 'continue';
    // A login window can arrive after the pickup is sent. On the spawn itself no walk or door
    // retry is needed. Recheck the pack and the loot guard after dismissing the window.
    if (offlineRespawn && item.distance === 0 && item.reachable !== false) {
        const before = ctx.held(g.id);
        if (isServiceWindowOpen(st())) return { error: 'service window blocks spawn pickup' };
        await s.bot.dismissBlockingUI();
        if (ctx.held(g.id) > before) return 'continue';
        if (isAnyWindowOpen(st())) return { error: 'window blocks spawn pickup' };
        const here = ctx.here();
        const same = (st()?.groundItems ?? []).find((i: any) => i.x === item.x && i.z === item.z && candidate(i));
        if (!same || here.x !== item.x || here.z !== item.z || same.reachable === false) return 'continue';
        const sent = await s.sdk.sendPickup(item.x, item.z, item.id);
        if (!sent.success) {
            if (isOwnKillLootBlockedResult(sent)) blockedGround.add(groundKey(item));
            return 'continue';
        }
        await waitUntil(s, state => ctx.held(g.id) > before || isAnyWindowOpen(state), { timeoutTicks: 4 });
        return 'continue';
    }
    // An item on a table indoors behind a shut door (the cheese at 3083,3260 or tomato at 3085,3261 in Draynor, door
    // 3088,3258) has no route: open the door and step through the threshold before pickup so pickupItem's distance<=2
    // check cannot click into the wall from outside.
    const triedDoors = new Set<string>();
    if (item.reachable === false) {
        const opened = await openAndEnterDoorTo(ctx, item, () => false, triedDoors);
        if (opened) triedDoors.add(opened);
    }
    let r: any = await s.bot.pickupItem(item);
    if (r?.success === false && r.reason === 'timeout') return 'continue';
    if (r && r.success === false && isOwnKillLootBlockedResult(r)) {
        blockedGround.add(groundKey(item));
        return 'continue';
    }
    if (r && r.success === false && r.reason === 'cant_reach') {
        let retriedSame = false;
        for (let attempt = 0; attempt < 2; attempt++) {
            let opened = await openAndEnterDoorTo(ctx, item, () => false, triedDoors);
            if (!opened && !retriedSame) {
                retriedSame = true;
                opened = await openAndEnterDoorTo(ctx, item, () => false);
            }
            if (!opened) break;
            triedDoors.add(opened);
            const fresh = (st()?.groundItems ?? []).find((i: any) => i.x === item.x && i.z === item.z && candidate(i));
            if (!fresh) return 'continue';
            r = await s.bot.pickupItem(fresh);
            if (r?.success === false && r.reason === 'timeout') return 'continue';
            if (r && r.success === false && isOwnKillLootBlockedResult(r)) {
                blockedGround.add(groundKey(fresh));
                return 'continue';
            }
            if (r?.success !== false || r.reason !== 'cant_reach') break;
        }
    }
    if (r && r.success === false && r.reason === 'cant_reach') {
        console.log(`QUEST_SWEEP_SPAWN ${JSON.stringify({ item: g.id, at: { x: item.x, z: item.z, level: item.level }, message: r.message })}`);
        return 'unreachable';
    }
    return 'wait';
}

/** The extra visits to a planned spawn (`near`) whose pickup was refused as blocked. */
const NEAR_BLOCKED_RETRIES = 2;
/** The error of a planned spawn that stayed blocked: a wait logged out does not open a path. */
export const NEAR_BLOCKED = 'near spawn blocked';
/**
 * Whether the round trip from the planned spawn to another one costs more than a respawn at the planned one. A run covers
 * two tiles a tick, so the round trip takes as many ticks as the distance has tiles (Aggie's tomato to Feldip Hills: 503). Bench: extra:errand-tomato-near.
 */
export const farFromNear = (near: Tile, at: Tile): boolean => near.level !== at.level || cheb(near, at) > SPAWN_WAIT_TICKS;

/** Ticks that a picked room's door gets for its Pick Lock tries before the gather takes its next source. */
const PICK_LOCK_TICKS = 80;

/** Walks to the locked door of `room` and picks it until the player stands inside. */
export async function enterPickedRoom(s: Session, room: PickedRoom, walk: (to: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }>): Promise<{ ok: boolean; reason?: string; detail?: string }> {
    const x = () => s.sdk.getState()?.player?.worldX ?? Infinity;
    const inside = () => x() <= room.x1;
    const walked = await walk(room.outside);
    if (!walked.ok) return walked;
    const from = s.tick();
    let picks = 0;
    while (!inside() && s.tick() - from < PICK_LOCK_TICKS) {
        const door = s.sdk.getState()?.nearbyLocs?.find(l => l.id === room.door.id && l.x === room.door.x && l.z === room.door.z);
        const op = door?.optionsWithIndex?.find(o => /^pick/i.test(o.text))?.opIndex;
        if (!door || op === undefined) {
            // The door is open for a moment after a player goes through it.
            await s.direct({ type: 'walkTo', x: room.inside.x, z: room.inside.z, running: true, reason: 'SDK' });
            await waitUntil(s, inside, { timeoutTicks: 4 });
            continue;
        }
        const news = messageCursor(s.sdk.getState()?.gameMessages);
        let outcome: PickLockOutcome = null;
        picks++;
        await s.sdk.sendInteractLoc(door.x, door.z, door.id, op);
        await waitUntil(s, () => (outcome = pickLockAnswer(news.next(s.sdk.getState()?.gameMessages))) !== null || inside(), { timeoutTicks: 5 });
        if (outcome === 'blocked') return { ok: false, reason: 'locked', detail: `${room.name}: Pick Lock refused` };
    }
    console.log(`QUEST_SWEEP_PICKED_ROOM ${JSON.stringify({ room: room.name, inside: inside(), picks, ticks: s.tick() - from })}`);
    return inside() ? { ok: true } : { ok: false, reason: 'locked', detail: `${room.name}: door shut after ${picks} picks` };
}

/**
 * In a picked room, steps within 2 tiles of `t` with a plain walk. For a target farther away the SDK attack and pickup
 * call walkTo first, and walkTo opens each door beside its path: hosted run 51411026921 seed 9 attacked a druid 3 tiles
 * away, went out through the tower door and stood at the outside of the west wall.
 */
async function nearInPickedRoom(s: Session, t: { x: number; z: number }): Promise<void> {
    const at = (): Tile => { const p = s.sdk.getState()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 }; };
    if (!pickedRoomAt(at()) || cheb(at(), { ...t, level: 0 }) <= 2) return;
    await s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
    await waitUntil(s, () => cheb(at(), { ...t, level: 0 }) <= 2, { timeoutTicks: 5 });
}

/** Opens the door of the picked room that the player stands in and steps out. Does nothing elsewhere. */
export async function leavePickedRoom(s: Session): Promise<void> {
    const p = () => s.sdk.getState()?.player;
    const at = p(), room = at && pickedRoomAt({ x: at.worldX, z: at.worldZ, level: at.level ?? 0 });
    if (!room) return;
    const out = () => (p()?.worldX ?? 0) > room.x1;
    for (let i = 0; i < 16 && !out(); i++) {
        const door = s.sdk.getState()?.nearbyLocs?.find(l => l.id === room.door.id && l.x === room.door.x && l.z === room.door.z);
        const op = door?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
        if (door && op !== undefined) await s.sdk.sendInteractLoc(door.x, door.z, door.id, op);
        else await s.direct({ type: 'walkTo', x: room.outside.x, z: room.outside.z, running: true, reason: 'SDK' });
        await waitUntil(s, out, { timeoutTicks: 6 });
    }
}

// Walk to each source and take the item until the pack holds the planned count. The gathers run in plan order and each
// takes the source the tour ranks first (ranksByTour); a ground spawn is waited on for its respawn, and a source out of
// reach gives way to the next. `destination` is where the bot goes after the gathers.
export async function gatherItems(
    s: Session,
    world: World,
    planned: readonly Gather[],
    walk: (to: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }> = to => goTo(s, world, to, accountOf(s), { legTimeoutTicks: 100 }),
    // passing: a stop on another walk, which leaves a bare mine and waits for no rock.
    opts: { destination?: Tile; offlineRespawn?: boolean; offlineTravel?: boolean; near?: Tile; passing?: boolean } = {},
): Promise<string | null> {
    const st = () => s.sdk.getState() as any;
    const held = (id: number) => count((st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), id);
    const skillLevel = (name: string): number => st()?.skills?.find((k: any) => k.name === name)?.baseLevel ?? 1;
    const wearing = (id: number): boolean => s.sdk.getEquipment().some((i: any) => i.id === id);
    const here = (): Tile => { const p = st()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 }; };
    // Each gather's target is fixed before any runs: a bead taken during another colour's series counts toward its own.
    // Two gathers of one id (an onion asked for and two more for Aggie's dye) add up: each one's target is the start count
    // plus the counts of that id up to and including it, and the map holds the sum of all of them.
    const start = here(), destination = opts.destination;
    // The players at each place of a priced kill series: the first look comes with the start, the next ones during the kills.
    const look = () => readCrowd(s.name, accountServer(s.name));
    let crowd = planned.some(crowdPriced) ? await look() : undefined;
    if (crowd) console.log(`QUEST_SWEEP_CROWD ${JSON.stringify(crowdView(planned, crowd))}`);
    const plannedSets = planned.map(g => gatherTourTiles(g, destination ? [start, destination] : [start], skillLevel, wearing, crowd));
    const order = killTourOrder(planned, start, destination, plannedSets);
    const gathers = order.map(k => planned[k]!), tourSets = order.map(k => plannedSets[k]!);
    if (order.some((k, i) => k !== i)) console.log(`QUEST_SWEEP_GATHER_ORDER ${JSON.stringify({ from: start, to: destination ?? null, gathers: gathers.map(g => g.id) })}`);
    const targets = new Map<number, number>();
    const goals = gathers.map(g => { const t = (targets.get(g.id) ?? held(g.id)) + g.count; targets.set(g.id, t); return t; });
    // The count each gather must reach: its goal less the spares of its id so far (Item `spare`). A spare is taken
    // only when on hand (spareOnHand), so a drained spawn or an empty pack ends the gather at this count.
    const spares = new Map<number, number>();
    const floors = gathers.map((g, i) => { const n = (spares.get(g.id) ?? 0) + (g.spare ?? 0); spares.set(g.id, n); return goals[i]! - n; });
    const blockedGround = new Set<string>();
    const groundKey = (item: { id: number; x: number; z: number }) => {
        const countOnTile = (st()?.groundItems ?? []).filter((i: any) => i.id === item.id && i.x === item.x && i.z === item.z).length;
        return `${item.id}:${item.x},${item.z}:${countOnTile}`;
    };
    const startPack = new Map<number, number>();
    for (const i of st()?.inventory ?? []) startPack.set(i.id, (startPack.get(i.id) ?? 0) + (i.count ?? 1));
    const ctx: GatherCtx = { s, st, held, here, walk, gathers, targets, blockedGround, groundKey, spotters: new Map(), startPack, noStack: new Set(), lastText: new Map() };

    for (const [i, g] of gathers.entries()) {
        const target = goals[i]!, floor = floors[i]!;
        const seriesDest = killSeries(g) && !gathers.slice(i + 1).some(h => !placeless(h) && !(killSeries(h) && KILL_SOURCES[h.id]?.name === KILL_SOURCES[g.id]?.name))
            ? destination
            : undefined;
        let sources = gatherSources(g, here(), skillLevel, wearing, seriesDest, crowd);
        // An upstairs shop buy (e.g. Magic Store owner on level 1) leaves here().level > 0; descend first when ground sources exist.
        if (!sources.length && here().level > 0) {
            await climbDownToGround(s, st, here);
            sources = gatherSources(g, here(), skillLevel, wearing, seriesDest, crowd);
            // No way down in view: rank the ground sources from the tile below, and the routed walk takes the stairs.
            // Route chain 50066689913 seed 8 combined pineapple chunks at Heckel Funch (Grand Tree, 2489,3488,1), saw no
            // climb-down, and failed "gathered 0 of 5 item 2138 (kill)" with no walk: every chicken spawn is on floor 0.
            if (!sources.length && here().level > 0) sources = gatherSources(g, { ...here(), level: 0 }, skillLevel, wearing, seriesDest, crowd);
        }
        const rest = tourSets.slice(i + 1);
        const toGo = ranksByTour(gathers, i, destination) ? tourCostToGo(rest, destination) : null;
        if (toGo) sources = rankSourcesForTour(sources, tourSets[i] ?? [], here(), toGo, g.how === 'use' ? stopCredit(rest) : undefined);
        if (g.how === 'mine') sources = preferMineClusters(sources, g.id, Math.max(1, target - held(g.id)), here());
        if (g.how === 'spawn' && g.id === 401 && (gathers[i + 1]?.id === 1781 ||
            (gathers[i + 1]?.id === 1783 && gathers[i + 1]?.how === 'use' && mainlandAsh(gathers.slice(i + 2), destination)))) {
            sources = seaweedForRange(sources, destination);
        }
        // The rat pen (RAT_PEN) beats the southern site by distance but has no route
        // from the cow fields. Keep it as a fallback if the southern leg fails.
        if (g.how === 'kill' && g.id === 2134 && sources[0] && inRatPen(sources[0])) {
            const south = sources.findIndex(t => t.x === 2999 && t.z === 3194 && t.level === 0);
            if (south > 0) sources.unshift(...sources.splice(south, 1));
        }
        let noRoute = noRouteBySession.get(s);
        if (g.how === 'spawn') sources = [...sources, ...fartherSpawns(openTiles(spawnsByDistance(g.id, here()), skillLevel, wearing), sources)];
        sources = noRouteLast(sources, noRoute);
        const scope = opts.offlineTravel ? coldTripScope.getStore() : undefined;
        const prepared = scope?.prepared;
        // A relog may move the player within the same area. Reorder this gather's
        // candidates only. A successful prepared route still requires its exact origin.
        const miss = prepared?.preferOtherSource && prepared.gatherMiss;
        if (miss && miss.item === g.id && sameCluster(here(), miss.origin)) {
            sources = noRouteLast(sources, new Set(sources.filter(t => sameCluster(t, miss.source)).map(tileKey)));
        }
        // The southern snape grass is a single spawn. Collect the pair on the
        // way north to Falador, keeping the first spot as a fallback.
        const first = sources[0];
        const rotate = g.how === 'spawn' && g.id === 231 && g.count > 1 &&
            first?.x === 2917 && first.z === 3274 && sources.some(t => t.z === 3295 || t.z === 3297);
        if (rotate) sources = [...sources, first];
        // Spawns lie in clusters (three egg spawns within 4 tiles beyond White Wolf Mountain): one with no route rules out
        // the rest of its cluster, so the walk moves on to the next place rather than searching the same ground again.
        const unreachable: Tile[] = [];
        const bare: Tile[] = [];
        const empty = new Set<string>();
        const gatherStart = held(g.id);
        let walks = 0, refused = 0;
        let nearBlocked: Tile | null = null, nearRetries = 0;
        let passingTaken = 0, passingSince: number | undefined;
        const passingOver = () => !!opts.passing && g.how === 'mine' && passingSince !== undefined
            && (passingTaken >= PASSING_TAKEN_ROCKS || s.tick() - passingSince >= PASSING_MINE_TICKS);
        for (let k = 0; k < sources.length; k++) {
            const at = sources[k]!;
            if (nearBlocked && farFromNear(opts.near!, at)) continue;
            // No walk to a source for a spare alone.
            if (held(g.id) >= target || held(g.id) >= floor || walks >= SOURCE_WALKS || passingOver()) break;
            if (bare.some(u => sameCluster(u, at)) || empty.has(tileKey(at))) continue;
            if (unreachable.some(u => sameCluster(u, at))) continue;
            walks++;
            const beforeTrip = scope?.trip;
            const origin = scope ? tileKey(here()) : '';
            const picked = pickedRoomAt(at);
            if (!picked) await leavePickedRoom(s);
            const walked = picked ? await enterPickedRoom(s, picked, walk) : await walk(at);
            console.log(`QUEST_SWEEP_GATHER_WALK ${JSON.stringify({ item: g.id, how: g.how, to: at, ok: walked.ok, detail: walked.detail })}`);
            if (!walked.ok) {
                // Yield a fresh, stationary timeout once. A resumed sweep keeps its alternatives.
                const trip = scope?.trip;
                if (trip && trip !== beforeTrip && !scope.unsafe && !prepared &&
                    walked.reason === 'timeout' && walked.detail?.startsWith('route-service timeout') &&
                    origin === tileKey(here()) && trip.key === origin + ',' + tileKey(at)) {
                    trip.gatherAlternatives = walks < SOURCE_WALKS && sources.some(other => !sameCluster(other, at));
                    if (trip.gatherAlternatives) trip.gatherMiss = { item: g.id, origin: here(), source: at };
                    return walked.detail;
                }
                unreachable.push(at);
                if (provedNoRoute(walked)) {
                    if (!noRoute) noRouteBySession.set(s, noRoute = new Set());
                    noRoute.add(tileKey(at));
                    // The search refused the walk before a step, so it costs no game tick and takes no walk from the budget.
                    if (++refused <= NO_ROUTE_SOURCES) walks--;
                }
                continue;
            }
            noRoute?.delete(tileKey(at));
            // Only the last visit counts: a spawn whose door opened and that a rival then took keeps its fallbacks.
            if (nearBlocked && sameCluster(at, nearBlocked)) nearBlocked = null;
            // A kill series at one source is summed when the source is left: kills, drops, and the ticks it stood with no free
            // animal in sight, so a run that ends short says whether the animals or the budget ran out.
            // A kill's attempt budget counts fights begun, not waits for a free animal or refused clicks; 400 rounds bound the rest.
            const tally = { kills: 0, drops: 0, idle: 0, fights: 0, switchedAt: 0, start: s.tick() };
            const onArrival = held(g.id);
            passingSince ??= s.tick();
            const missedPlants = new Set<string>();
            let takenRocks = 0;
            let lookedAt = s.tick();
            // A swing at a rock misses as often as it hits at Mining 1, so a mine has four tries an ore.
            for (let tries = 0; tries < (g.how === 'kill' ? Math.max(400, 4 * killAttempts(g.id, g.count)) : 400) && (g.how === 'kill' ? tally.fights < killAttempts(g.id, g.count) : tries < (g.how === 'mine' || g.how === 'chop' ? 4 * g.count : g.count) + 3) && held(g.id) < target; tries++) {
                const before = held(g.id);
                if (before >= floor && !spareOnHand(g, held)) break;
                // Other players come and go: a kill series moves on when another place is much cheaper with the players there now.
                if (crowd && crowdPriced(g) && s.tick() - lookedAt >= CROWD_LOOK_TICKS) {
                    lookedAt = s.tick();
                    void look().then(c => { crowd = c ?? crowd; });
                    const next = walks < SOURCE_WALKS ? cheaperPlace(g, here(), openTiles, crowd, skillLevel, wearing, seriesDest) : undefined;
                    if (next) {
                        console.log(`QUEST_SWEEP_CROWD_MOVE ${JSON.stringify({ item: g.id, from: at, to: next, kills: tally.kills })}`);
                        sources = [...sources.slice(0, k + 1), next, ...sources.slice(k + 1).filter(t => t !== next)];
                        break;
                    }
                }
                if (picked && !pickedRoomAt(here()) && !(await enterPickedRoom(s, picked, walk)).ok) break;
                const coalNext = () => walks < SOURCE_WALKS
                    ? nextMineSite(sources.slice(k + 1), here(), [...unreachable, ...bare], toGo) : null;
                const offline: CoalOffline | null = g.how === 'mine' && opts.offlineRespawn
                    ? { mined: before > onArrival || before > gatherStart, get nextSite() { return coalNext()?.site ?? null; } }
                    : null;
                const outcome: StepOutcome =
                    g.how === 'mine' ? await stepMine(ctx, g, at, before, offline, opts.passing)
                        : g.how === 'chop' ? await stepChop(ctx, g, at, before)
                        : g.how === 'burn' ? await stepBurn(ctx, g, before)
                        : g.how === 'use' ? await stepUse(ctx, g, at, before)
                        : g.how === 'combine' ? await stepCombine(ctx, g)
                        : g.how === 'identify' ? await stepIdentify(ctx, g, before)
                        : g.how === 'pick' ? await stepPick(ctx, g, before, missedPlants)
                        : g.how === 'npc' ? await stepNpc(ctx, g, before)
                        : g.how === 'kill' ? await stepKill(ctx, g, tally)
                        : g.how === 'milk' ? await stepMilk(ctx, before)
                        : g.how === 'loc' ? await stepLoc(ctx, g)
                        : await stepSpawn(ctx, g, at, !!opts.offlineRespawn, onArrival, rotate && walks === 1, floor);
                if (typeof outcome === 'object') return outcome.error;
                if (outcome === 'break') {
                    if (g.how === 'kill' && !tally.fights && !tally.kills) {
                        const rest = sources.slice(k + 1).filter(t => !empty.has(tileKey(t)) && !unreachable.some(u => sameCluster(u, t)));
                        for (const t of emptyKillSpawns(rest, here())) empty.add(tileKey(t));
                    }
                    break;
                }
                if (outcome === 'unreachable') {
                    if (g.how === 'spawn' && opts.near && sameCluster(at, opts.near)) {
                        nearBlocked = at;
                        // The walk and the door again: a door can shut between the walk and the pickup.
                        if (nearRetries < NEAR_BLOCKED_RETRIES) { nearRetries++; k--; break; }
                    }
                    unreachable.push(at);
                    break;
                }
                if (outcome === 'depleted') {
                    bare.push(here());
                    const next = coalNext();
                    if (next) sources = [...sources.slice(0, k + 1), ...next.rest];
                    break;
                }
                if (outcome === 'taken' && takenRocks++ < TAKEN_ROCKS) tries--;
                if (outcome === 'taken') passingTaken++;
                if (passingOver()) break;
                if (outcome === 'continue' || outcome === 'taken') continue;
                await waitUntil(s, () => held(g.id) > before, { timeoutTicks: 15 });
            }
            if (g.how === 'kill') console.log(`QUEST_SWEEP_KILLS ${JSON.stringify({ item: g.id, at, fights: tally.fights, kills: tally.kills, drops: tally.drops, idle: tally.idle, ticks: s.tick() - tally.start, held: held(g.id), target })}`);
        }
        // The route search plans from the ground floor: come down from an upstairs source.
        await climbDownToGround(s, st, here);
        await leavePickedRoom(s);
        console.log(`QUEST_SWEEP_GATHER ${JSON.stringify({ item: g.id, how: g.how, count: g.count, held: held(g.id), target, ...(floor < target ? { floor } : {}) })}`);
        if (held(g.id) < floor) return `${nearBlocked ? `${NEAR_BLOCKED}: ` : ''}gathered ${g.count - (target - held(g.id))} of ${g.count} item ${g.id} (${g.how})${ctx.lastText.has(g.id) ? `, last game text: ${ctx.lastText.get(g.id)}` : ''}`;
    }
    return null;
}
