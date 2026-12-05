// Gathering plan builder choosing spawns, cows, locs, pickables, kills, NPC crafts, mining and fires.
import { locsByDistance, spawnsByDistance } from '../spawn-index';
import { canKill, killStyle } from './combat';
import {
    AXES,
    BRONZE_PICKAXE,
    BUCKET,
    BURN_SOURCES,
    CHOP_SOURCES,
    COMBINE_SOURCES,
    KILL_SOURCES,
    LOC_SOURCES,
    MILK,
    MINE_SOURCES,
    NPC_SOURCES,
    PICK_SOURCES,
    TINDERBOX,
    USE_SOURCES,
    cows,
    killSpawns,
    nearest,
    openTiles,
    type Gather,
    type Item,
    type Tile,
} from './sources';

// Recipes nest at most this deep: a redberry pie is a range use on an uncooked pie, from a pie shell, from pastry dough,
// from a bucket of water, from an empty bucket.
const MAX_DEPTH = 6;

// A spawn wins over a shop when it is nearer: eggs lie by Lumbridge, while the only egg seller is in Rellekka.
// `seller` gives the straight-line distance to the nearest seller (Infinity when no shop sells the item).
// A recipe's ingredients are planned like any missing item (a spawn, a plant, a shop, a kill, another recipe) and its
// own step follows them, so the gathers run ingredients first. `coins` is what the recipes cost; `still` is what no
// source covers and the shop plan takes.
export function gatherPlan(
    missing: readonly Item[],
    at: Tile,
    spawns: (id: number, at: Tile) => Tile[] = spawnsByDistance,
    seller: (id: number) => number = () => Infinity,
    kills: (id: number) => Tile[] = killSpawns,
    attack = 99,
    ranged = 1,
    picks: (loc: number, at: Tile) => Tile[] = locsByDistance,
    magic = 1,
    strength = attack,
    skill: (name: string) => number = () => 99,
) {
    const open = (tiles: readonly Tile[]) => openTiles(tiles, skill);
    const gathers: Gather[] = [], still: Item[] = [], tools: Item[] = [];
    let coins = 0;
    const d = (t: Tile) => Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z));
    // With no seller, the nearest animal that drops the item every kill bounds the spawns worth waiting on.
    const killReach = (id: number, sold: number) => sold === Infinity && KILL_SOURCES[id]?.chance === 1 && canKill(id, attack, ranged, magic, strength)
        ? Math.min(...open(kills(id)).filter(t => t.level === at.level).map(d)) : sold;
    const place = (m: Item, depth: number): void => {
        const sold = seller(m.id), spots = open(spawns(m.id, at)), spot = spots[0], reach = killReach(m.id, sold);
        const pick = PICK_SOURCES[m.id] ? open(picks(PICK_SOURCES[m.id]!.loc, at))[0] : undefined;
        const useTiles = USE_SOURCES[m.id] ? nearest(open(USE_SOURCES[m.id]!.tiles), at) : [];
        // Milk comes from the nearest cow when it is nearer than the spawn and the seller: the milk spawn and seller are both
        // far north while cows graze beside Lumbridge and Ardougne.
        const cow = m.id === MILK ? nearest(open(cows()), at)[0] : undefined;
        if (m.id === MILK && (sold === Infinity || (cow && d(cow) < Math.min(sold, spot ? d(spot) : Infinity)))) {
            gathers.push({ ...m, how: 'milk' });
            tools.push({ id: BUCKET, count: m.count });
        }
        // A loc that hands the item out for a use beats a farther spawn: a bucket of water from the sink by the Ardougne bank,
        // not the spawn at Catherby.
        // Each spawn gives one item at a time, so a count beyond the spawns within the seller's distance (four buckets, one
        // bucket spawn by the bank) goes to the shop; with no seller the spawns are waited on, unless an animal nearer than
        // enough spawns drops the item every kill (25 bones from chickens, not 25 respawns of the bone spawn east of Varrock).
        // An NPC that hands the item over beats a farther spawn too: Ned's rope in Draynor, not the rope on Karamja.
        else if (spot && d(spot) < sold && (spots.filter(t => d(t) < reach).length >= m.count || reach === Infinity) && !useTiles.some(t => d(t) < d(spot))
            && !(NPC_SOURCES[m.id] && depth < MAX_DEPTH && d(NPC_SOURCES[m.id]!.tile) < d(spot))) {
            gathers.push({ ...m, how: 'spawn' });
        } else if (LOC_SOURCES[m.id] && d(LOC_SOURCES[m.id]!.tile) < sold) {
            gathers.push({ ...m, how: 'loc' });
        } else if (pick && d(pick) < sold) {
            gathers.push({ ...m, how: 'pick' });
        }
        // A kill wins over a shop when its animal is nearer, as a spawn does: Rufus in Canifis sells every meat, 850 tiles
        // from Ardougne and behind Priest in Peril, while cows graze beside the Ardougne banks.
        // A stack drop (40 feathers take about 8 chicken kills) is killed for only when no shop sells it.
        else if (canKill(m.id, attack, ranged, magic, strength) && (KILL_SOURCES[m.id]?.each === undefined || sold === Infinity)
            && open(kills(m.id)).some(t => t.level === at.level && d(t) < sold)) {
            const style = killStyle(m.id, attack, ranged, magic, strength)!;
            gathers.push({ ...m, how: 'kill', ...(style === 'melee' ? {} : { kit: style }) });
        }
        // A loc that hands the item out for a use beats a shop farther off, as a spawn does: the sink by the Ardougne bank
        // fills a bucket where the nearest bucket-of-water seller is Jossik at the Lighthouse.
        else if (USE_SOURCES[m.id] && depth < MAX_DEPTH && useTiles.some(t => d(t) < sold)
            && (!USE_SOURCES[m.id]!.skill || skill(USE_SOURCES[m.id]!.skill!.name) >= USE_SOURCES[m.id]!.skill!.level)) {
            const src = USE_SOURCES[m.id]!, g0 = gathers.length, s0 = still.length;
            for (const id of src.uses) place({ id, count: m.count + (src.spare ?? 0) }, depth + 1);
            // A spare whose failure hands its container back doubles only the raw inputs: the container and the
            // products remade from it are planned for the count alone.
            if (src.refill && src.spare) {
                const less = new Set([src.refill.back, ...src.refill.remake]);
                for (const [list, from] of [[gathers, g0], [still, s0]] as const) {
                    for (let i = list.length - 1; i >= from; i--) {
                        const it = list[i]!;
                        if (!less.has(it.id)) continue;
                        it.count -= src.spare;
                        if (it.count <= 0) list.splice(i, 1);
                    }
                }
            }
            gathers.push({ ...m, how: 'use' });
        }
        // An NPC that hands the item over beats a farther shop: Ned's rope in Draynor, not the Ardougne rope shops.
        else if (NPC_SOURCES[m.id] && depth < MAX_DEPTH && d(NPC_SOURCES[m.id]!.tile) < sold) {
            const r = NPC_SOURCES[m.id]!, units = Math.ceil(m.count / r.yields);
            for (const n of r.needs) place({ id: n.id, count: n.count * units }, depth + 1);
            coins += r.coins * units;
            gathers.push({ id: m.id, count: units * r.yields, how: 'npc' });
        } else if (sold < Infinity) {
            still.push(m);
        } else if (COMBINE_SOURCES[m.id] && depth < MAX_DEPTH) {
            for (const id of COMBINE_SOURCES[m.id]!) place({ id, count: m.count }, depth + 1);
            gathers.push({ ...m, how: 'combine' });
        } else if (MINE_SOURCES[m.id] && nearest(open(MINE_SOURCES[m.id]!.tiles), at).some(t => d(t) < sold)) {
            gathers.push({ ...m, how: 'mine' });
            if (!tools.some(t => t.id === BRONZE_PICKAXE)) tools.push({ id: BRONZE_PICKAXE, count: 1 });
        } else if (BURN_SOURCES[m.id] && depth < MAX_DEPTH) {
            const b = BURN_SOURCES[m.id]!;
            place({ id: b.logs, count: m.count }, depth + 1);
            if (b.uses) place({ id: b.uses, count: m.count }, depth + 1);
            if (!tools.some(t => t.id === TINDERBOX)) tools.push({ id: TINDERBOX, count: 1 });
            gathers.push({ ...m, how: 'burn' });
        } else {
            still.push(m);
        }
    };
    for (const m of missing) place(m, 0);
    return { gathers, still, tools, coins };
}

// Spawns farther than this from the nearest one are another place: the executor walks the nearest cluster first.
const CHOP_CLUSTER = 10;

// A spawn gather that asks more items than the nearest cluster of spawns holds waits for respawns there: six logs from
// the three log spawns at 2458-2464,3187-3191 waited 76 ticks (hosted run 47501291522, tree-gnome-village, seeds 7-9).
// With an owned axe the cluster's spawns are taken and the rest is chopped from the trees beside them, about 16 ticks
// a log. Null when no gather changes; `tool` is the best owned axe.
export function chopSplit(
    gathers: readonly Gather[],
    at: Tile,
    owned: readonly Item[],
    skill: (name: string) => number,
    spawns: (id: number, at: Tile) => Tile[] = spawnsByDistance,
): { gathers: Gather[]; tool: Item; chopped: Item[] } | null {
    const axe = AXES.find(id => owned.some(i => i.id === id && i.count > 0));
    if (axe === undefined) return null;
    const out: Gather[] = [], chopped: Item[] = [];
    for (const g of gathers) {
        const src = CHOP_SOURCES[g.id], spots = g.how === 'spawn' && src && skill('Woodcutting') >= src.level ? openTiles(spawns(g.id, at), skill) : [];
        const first = spots[0];
        const near = first ? spots.filter(t => t.level === first.level && Math.max(Math.abs(t.x - first.x), Math.abs(t.z - first.z)) <= CHOP_CLUSTER).length : 0;
        if (!first || near >= g.count) { out.push(g); continue; }
        out.push({ ...g, count: near }, { id: g.id, count: g.count - near, how: 'chop' });
        chopped.push({ id: g.id, count: g.count - near });
    }
    return chopped.length ? { gathers: out, tool: { id: axe, count: 1 }, chopped } : null;
}
