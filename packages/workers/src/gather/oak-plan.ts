// The next tree at the oaks of the low Wilderness, for a woodcutter that rolls 2 ticks after a hit (oak-beat.ts).
// Pure code: the ground, the lines of sight of the helper, and a planner that plays each choice forward many times.

export interface Tile { readonly x: number; readonly z: number }
export interface OakTree extends Tile { readonly size: number; readonly oak: boolean }

// The ground at x 3003 to 3029, from z 3544 down to z 3521 (maps/m46_55.jm2, m47_55.jm2). O is an oak, t a normal tree, # is blocked.
const WEST = 3003, NORTH = 3544;
const GROUND = [
    '...#######..##########.....',
    '..##...########....####....',
    '.##.................####...',
    '###....OOO...........###...',
    '##.....OOOtt....tt....###..',
    '##.....OOOtttt..tt....###..',
    '#.......ttttttOOO.....#####',
    '........tttt..OOO.....#####',
    '.......OOO....OOO......####',
    '.......OOOtt...........####',
    '.......OOOtt...........####',
    '..............tt.tt....####',
    '..............tt.tt....####',
    '........................###',
    '..........................#',
    '......tt....##......tt....#',
    '......tt....####....tt.tt..',
    '.......OOO....##.......tt..',
    '.......OOOtt...........OOO.',
    '.......OOOtt.........ttOOO.',
    '......tt.............ttOOOt',
    '......tt...tt..........tt.t',
    '...........tt..........tt..',
    '...........................',
];
export const OAK_TREES: readonly OakTree[] = [
    ...([[3010, 3534], [3010, 3539], [3017, 3536], [3010, 3525]] as const).map(([x, z]) => ({ x, z, size: 3, oak: true })),
    ...([[3011, 3537], [3013, 3534], [3013, 3537], [3013, 3539], [3015, 3538], [3017, 3532], [3019, 3539], [3020, 3532], [3009, 3528], [3013, 3525], [3009, 3523]] as const)
        .map(([x, z]) => ({ x, z, size: 2, oak: false })),
];
export const OAK_START: Tile = { x: 3010, z: 3537 };
/** The place where the helper logs out before the run, beside the first oak. */
export const OAK_THROWER_POST = { x: 3010, z: 3533 } as const;
/** The Prayer level of Protect from Missiles. */
export const MISSILES_LEVEL = 40;
const KNIVES_NEEDED = 1_200;

/** The first thing that the helper that throws lacks, or undefined. */
export function throwerFault(s: { skills: Readonly<Record<string, number>>; knives: number; at?: Tile }): string | undefined {
    for (const skill of ['Ranged', 'Attack', 'Strength', 'Defence', 'Magic']) if ((s.skills[skill] ?? 1) !== 1) return `${skill} is ${s.skills[skill]}, not 1`;
    // At Wilderness level 1 the combat levels of the two accounts can differ by 1 only.
    if (s.skills.Prayer !== MISSILES_LEVEL) return `Prayer is ${s.skills.Prayer ?? 1}, not ${MISSILES_LEVEL}`;
    if (s.knives < KNIVES_NEEDED) return `${s.knives} of ${KNIVES_NEEDED} bronze knives`;
    if (!s.at || Math.max(Math.abs(s.at.x - OAK_THROWER_POST.x), Math.abs(s.at.z - OAK_THROWER_POST.z)) > 4) return `stands at ${s.at?.x},${s.at?.z}, not beside the oaks`;
    return undefined;
}
/** The range of a thrown knife (bronze_knife attackrange). */
export const THROW_RANGE = 4;
const MAX_RESPAWN = 60;

const id = (x: number, z: number) => `${x},${z}`;
const free = (x: number, z: number) => GROUND[NORTH - z]?.[x - WEST] === '.';

export function besideTree(at: Tile, t: OakTree): boolean {
    const inX = at.x >= t.x && at.x < t.x + t.size, inZ = at.z >= t.z && at.z < t.z + t.size;
    return ((at.x === t.x - 1 || at.x === t.x + t.size) && inZ) || ((at.z === t.z - 1 || at.z === t.z + t.size) && inX);
}

const stepCache = new Map<string, Map<string, number>>();
/** Steps from one tile to each free tile around the trees. A diagonal step needs both side tiles free. */
export function oakSteps(from: Tile): Map<string, number> {
    const key = id(from.x, from.z), known = stepCache.get(key);
    if (known) return known;
    const dist = new Map([[key, 0]]), queue: Tile[] = [from];
    for (let i = 0; i < queue.length; i++) {
        const q = queue[i]!, d = dist.get(id(q.x, q.z))!;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const x = q.x + dx, z = q.z + dz;
            if ((!dx && !dz) || dist.has(id(x, z)) || !free(x, z)) continue;
            if (dx && dz && (!free(x, q.z) || !free(q.x, z))) continue;
            dist.set(id(x, z), d + 1);
            queue.push({ x, z });
        }
    }
    stepCache.set(key, dist);
    return dist;
}
/** True on a tile from which the planner knows the way to the oaks. */
export const onOakGround = (at: Tile): boolean => free(at.x, at.z) && stepsTo(at, OAK_START) < 99;
export const stepsTo = (from: Tile, to: Tile): number => oakSteps(from).get(id(to.x, to.z)) ?? 99;

/** The line of sight of the server (routefinder/LineValidator.ts). Trees and fences count as closed, also a stump, to be safe. */
export function seesTile(from: Tile, to: Tile): boolean {
    const dx = to.x - from.x, dz = to.z - from.z, long = Math.max(Math.abs(dx), Math.abs(dz));
    if (!long) return false;
    const alongX = Math.abs(dx) > Math.abs(dz);
    const step = Math.sign(alongX ? dx : dz), side = alongX ? dz : dx;
    let main = alongX ? from.x : from.z, scaled = ((alongX ? from.z : from.x) << 16) + 32768 + (side >= 0 ? 0 : -1);
    const tangent = ((side << 16) / long) | 0, open = (a: number, b: number) => (alongX ? free(a, b) : free(b, a));
    for (let i = 0; i < long; i++) {
        main += step;
        const now = scaled >> 16;
        if (!open(main, now)) return false;
        scaled += tangent;
        const next = scaled >> 16;
        if (next !== now && !open(main, next)) return false;
    }
    return true;
}

/**
 * True when both players see each other. A line can be clear in one direction only. The woodcutter then steps toward the helper to hit
 * back, and loses its place at the tree.
 */
export const facesTile = (a: Tile, b: Tile): boolean => seesTile(a, b) && seesTile(b, a);

const throwTiles = new Map<string, readonly Tile[]>();
/** Each tile with a clear throw at `stand`. */
function throwsAt(stand: Tile): readonly Tile[] {
    const key = id(stand.x, stand.z), known = throwTiles.get(key);
    if (known) return known;
    const out: Tile[] = [], ground = oakSteps(OAK_START);
    for (let x = stand.x - THROW_RANGE; x <= stand.x + THROW_RANGE; x++) for (let z = stand.z - THROW_RANGE; z <= stand.z + THROW_RANGE; z++) {
        if (ground.has(id(x, z)) && facesTile({ x, z }, stand)) out.push({ x, z });
    }
    throwTiles.set(key, out);
    return out;
}
/** Ticks of a run from `from` until the helper can throw at `stand`. */
function ticksToThrow(from: Tile, stand: Tile): number {
    const steps = oakSteps(from);
    let best = 99;
    for (const t of throwsAt(stand)) best = Math.min(best, steps.get(id(t.x, t.z)) ?? 99);
    return Math.ceil(best / 2);
}
const lateCache = new Map<string, number>();
/** Ticks by which a helper on `post` comes late for the first throw at the woodcutter's next oak. The throw is due one tick before the roll at the latest. */
function lateFor(post: Tile, stand: Tile, oak: number): number {
    const key = `${id(post.x, post.z)}|${id(stand.x, stand.z)}|${oak}`, known = lateCache.get(key);
    if (known !== undefined) return known;
    const next = optionsFrom(stand).find(p => p.tree === oak);
    const late = next ? Math.max(0, ticksToThrow(post, STANDS[next.stand]!.at) - (next.ticks - 1)) : 0;
    lateCache.set(key, late);
    return late;
}

/**
 * The tile for the helper while the woodcutter works on `stand`. `due` is the number of ticks until the first throw. A late first throw costs
 * its ticks at once. A tile that comes late for the next oaks costs them at the next change of tree. `soon` tells if an oak stands by then.
 */
export function throwPost(stand: Tile, from: Tile, due: number, soon: (tree: number) => boolean): Tile | undefined {
    const steps = oakSteps(from), oaks = OAK_TREES.flatMap((t, i) => (t.oak && !besideTree(stand, t) ? [i] : []));
    let best: Tile | undefined, bestCost = Infinity;
    for (const t of throwsAt(stand)) {
        const far = steps.get(id(t.x, t.z));
        if (far === undefined) continue;
        let next = 0, weight = 0;
        for (const i of oaks) { const w = soon(i) ? 1 : 0.2; next += w * lateFor(t, stand, i); weight += w; }
        const cost = Math.max(0, Math.ceil(far / 2) - due) + (weight ? next / weight : 0) + far / 1_000;
        if (cost < bestCost) { bestCost = cost; best = t; }
    }
    return best;
}

interface Stand { readonly at: Tile; readonly trees: readonly number[] }
const STANDS: readonly Stand[] = GROUND.flatMap((row, r) => [...row].flatMap((c, i) => {
    const at = { x: WEST + i, z: NORTH - r };
    const trees = c === '.' ? OAK_TREES.flatMap((t, k) => (besideTree(at, t) ? [k] : [])) : [];
    return trees.length && stepsTo(OAK_START, at) < 99 ? [{ at, trees }] : [];
}));

/** The chance of a log in one roll with a rune axe (trees.dbrow, PlayerOps.ts STAT_RANDOM). */
export function logChance(oak: boolean, level: number): number {
    const low = oak ? 112 : 224, high = oak ? 350 : 700;
    return Math.min(1, (Math.floor((low * (99 - level)) / 98) + Math.floor((high * (level - 1)) / 98) + 1) / 256);
}

/** Ticks from one roll to a roll on a tile `steps` away: 2 with a hit on the same tile, else the knife (3) and the walk. */
export const rollTicks = (steps: number): number => (steps === 0 ? 2 : Math.max(3, Math.ceil(steps / 2) + 1));

interface Option { readonly tree: number; readonly stand: number; readonly steps: number; readonly ticks: number }
const optionCache = new Map<string, readonly Option[]>();
/** For each tree: the tiles that are reached first, and the ones of the next tick that touch a second oak. */
function optionsFrom(at: Tile): readonly Option[] {
    const key = id(at.x, at.z), known = optionCache.get(key);
    if (known) return known;
    const steps = oakSteps(at), out: Option[] = [];
    OAK_TREES.forEach((_, tree) => {
        const all = STANDS.flatMap((s, stand) => {
            const far = s.trees.includes(tree) ? steps.get(id(s.at.x, s.at.z)) : undefined;
            return far === undefined || far > 24 ? [] : [{ tree, stand, steps: far, ticks: rollTicks(far), oaks: s.trees.filter(k => OAK_TREES[k]!.oak).length }];
        }).sort((a, b) => a.ticks - b.ticks || b.oaks - a.oaks || a.steps - b.steps);
        const first = all[0];
        if (!first) return;
        const kept = all.filter(o => o.ticks === first.ticks || o.oaks > 1).slice(0, 4);
        out.push(...kept);
    });
    optionCache.set(key, out);
    return out;
}

/** The options of each stand as flat numbers: tree, stand, steps and ticks. The search reads them some 100,000 times for one choice. */
let standOptions: readonly Int32Array[] | undefined;
const optionsOfStands = (): readonly Int32Array[] =>
    standOptions ??= STANDS.map(s => Int32Array.from(optionsFrom(s.at).flatMap(p => [p.tree, p.stand, p.steps, p.ticks])));

export interface TreeChoice { readonly tree: number; readonly stand: Tile; readonly steps: number; readonly roll: number }
export interface OakView {
    readonly at: Tile;
    /** The tick of the last roll. */
    readonly now: number;
    readonly level: number;
    /** For each tree the tick that shows it again, 0 when it stands. */
    readonly back: readonly number[];
    /** A new level: its window holds the player for one tick. */
    readonly levelled?: boolean;
}
const RATE = 400, OAK_XP = 937.5, TREE_XP = 625, TREE_BACK = 160;

/** Fills the tables of throwPost for each tile beside an oak. The first use of a tile takes some ms, too long for a tick of the run. */
export function warmPosts(): void {
    for (const s of STANDS) if (s.trees.some(t => OAK_TREES[t]!.oak)) throwPost(s.at, OAK_THROWER_POST, 9, () => true);
}

/** Plays each choice forward `plays` times and gives the one with the most XP over the ticks that it takes. */
export function chooseTree(v: OakView, o: { respawn?: number; plays?: number; horizon?: number; rate?: number; random?: () => number } = {}): TreeChoice | undefined {
    const respawn = Math.min(MAX_RESPAWN, o.respawn ?? 20), plays = o.plays ?? 60, horizon = o.horizon ?? 70, rate = o.rate ?? RATE, seed = Math.floor((o.random ?? Math.random)() * 2 ** 31);
    const chance = OAK_TREES.map(t => (t.oak && v.level < 15 ? 0 : logChance(t.oak, v.level)));
    const worth = OAK_TREES.map((t, i) => (t.oak ? OAK_XP : TREE_XP) * chance[i]!);
    const back = new Float64Array(OAK_TREES.length), options = optionsOfStands(), oak = OAK_TREES.map(t => t.oak);
    const bonus = worth.map((w, i) => (chance[i] ? w + (oak[i] ? 500 : 0) : -Infinity));
    // The best option by its first roll alone.
    let toTree = -1, toStand = -1, toRoll = 0;
    const base = (stand: number, t: number): boolean => {
        const list = options[stand]!;
        let bestScore = -Infinity;
        toTree = -1;
        for (let i = 0; i < list.length; i += 4) {
            const tree = list[i]!, ready = back[tree]!, roll = Math.max(t + list[i + 3]!, ready > t ? ready + 1 : 0);
            const score = bonus[tree]! - rate * (roll - t) - list[i + 2]!;
            if (score > bestScore) { bestScore = score; toTree = tree; toStand = list[i + 1]!; toRoll = roll; }
        }
        return toTree >= 0;
    };
    const first = optionsFrom(v.at).filter(p => chance[p.tree]);
    let best: TreeChoice | undefined, bestValue = -Infinity;
    for (const p of first) {
        const ticks = v.levelled && p.steps > 0 ? Math.max(p.ticks, Math.ceil(p.steps / 2) + 2) : p.ticks;
        const roll0 = Math.max(v.now + ticks, v.back[p.tree]! > v.now ? v.back[p.tree]! + 1 : 0);
        if (roll0 - v.now > respawn + 12) continue;
        let value = 0;
        for (let k = 0; k < plays; k++) {
            back.set(v.back);
            // Each choice plays the same random numbers, so their difference has less noise.
            let r = (seed + k * 7919) | 0;
            const random = () => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return ((r >> 8) & 0x3fffff) / 0x400000; };
            let t = roll0, stand = p.stand, tree = p.tree, xp = 0;
            for (;;) {
                let up = true;
                if (random() < chance[tree]!) {
                    xp += oak[tree] ? OAK_XP : TREE_XP;
                    if (!oak[tree] || random() < 0.125) { up = false; back[tree] = t + (oak[tree] ? respawn : TREE_BACK); }
                }
                if (t - v.now >= horizon) break;
                if (up && oak[tree]) { t += 2; continue; }
                if (!base(stand, t)) break;
                t = toRoll; stand = toStand; tree = toTree;
            }
            value += xp - rate * (t - v.now);
        }
        if (value > bestValue) { bestValue = value; best = { tree: p.tree, stand: STANDS[p.stand]!.at, steps: p.steps, roll: roll0 }; }
    }
    return best;
}
