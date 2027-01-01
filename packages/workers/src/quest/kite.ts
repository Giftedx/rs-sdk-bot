// Shoots a melee monster that would win the fight by hand: the player steps away between two shots. A monster walks one
// tile a tick and takes the straight way to its target (Npc.ts, naive path), and the player runs two, so a tree or a
// few open tiles keep it off.
export interface KiteTile { x: number; z: number }
/** Whether a one-tile step from (x, z) is open: the collision of the loaded scene. */
export type CanStep = (x: number, z: number, dx: number, dz: number) => boolean;

/** Tiles between the player and a square monster with its south-west tile at `foe`: 1 is adjacent, 0 is inside. */
export function kiteGap(me: KiteTile, foe: KiteTile, size: number): number {
    const dx = Math.max(foe.x - me.x, me.x - (foe.x + size - 1), 0), dz = Math.max(foe.z - me.z, me.z - (foe.z + size - 1), 0);
    return Math.max(dx, dz);
}

/** Whether a monster at `foe` can hit the player: beside it, and not at a corner. */
export function kiteTouches(me: KiteTile, foe: KiteTile, size: number): boolean {
    const dx = Math.max(foe.x - me.x, me.x - (foe.x + size - 1), 0), dz = Math.max(foe.z - me.z, me.z - (foe.z + size - 1), 0);
    return dx + dz <= 1;
}

/** Whether the player can strike the monster from `me`: on a tile at its side with no wall between. `canStep` ignores the monster's own tiles. */
export function kiteBeside(me: KiteTile, foe: KiteTile, size: number, canStep: CanStep): boolean {
    if (kiteGap(me, foe, size) !== 1 || !kiteTouches(me, foe, size)) return false;
    return canStep(me.x, me.z, me.x < foe.x ? 1 : me.x >= foe.x + size ? -1 : 0, me.z < foe.z ? 1 : me.z >= foe.z + size ? -1 : 0);
}

/** The next south-west tile of the monster: diagonal, then along x, then along z, and no way round an obstacle. */
export function kiteFoeStep(me: KiteTile, foe: KiteTile, size: number, canStep: CanStep): KiteTile {
    if (kiteTouches(me, foe, size)) return foe;
    const dx = me.x < foe.x ? -1 : me.x > foe.x + size - 1 ? 1 : 0, dz = me.z < foe.z ? -1 : me.z > foe.z + size - 1 ? 1 : 0;
    const open = (sx: number, sz: number) => {
        if (!sx && !sz) return false;
        for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) if (!canStep(foe.x + i, foe.z + j, sx, sz)) return false;
        return true;
    };
    for (const [sx, sz] of [[dx, dz], [dx, 0], [0, dz]] as const) if (open(sx, sz)) return { x: foe.x + sx, z: foe.z + sz };
    return foe;
}

const STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** The tiles that one tick of running reaches: up to two steps. */
export function kiteReach(me: KiteTile, canStep: CanStep): KiteTile[] {
    const seen = new Map<string, KiteTile>([[`${me.x},${me.z}`, me]]);
    let edge = [me];
    for (let n = 0; n < 2; n++) {
        const next: KiteTile[] = [];
        for (const t of edge) for (const [dx, dz] of STEPS) {
            const to = { x: t.x + dx, z: t.z + dz }, key = `${to.x},${to.z}`;
            if (seen.has(key) || !canStep(t.x, t.z, dx, dz)) continue;
            seen.set(key, to);
            next.push(to);
        }
        edge = next;
    }
    return [...seen.values()];
}

/** The best tiles kept at each tick of the search. */
const KITE_WIDTH = 12;
/** The gap that lets a shot go with no hit: the monster takes one step before the shot. */
const KITE_SAFE_GAP = 3;

/**
 * Where to stand after this tick, `ready` ticks before the next shot. The search plays the ticks to the shot and the two
 * after it, and takes the way with the fewest ticks beside the monster, then the one that ends in reach of it. The first
 * tick is always a step: a shot that is ready but not safe (kiteShotSafe) waits for it.
 */
export function kiteMove(o: { me: KiteTile; foe: KiteTile; size: number; ready: number; range: number; canStep: CanStep }): KiteTile {
    type Way = { first: KiteTile; me: KiteTile; foe: KiteTile; cost: number };
    let ways: Way[] = [{ first: o.me, me: o.me, foe: o.foe, cost: 0 }];
    const ready = Math.max(1, o.ready);
    for (let t = 0; t < ready + 2; t++) {
        const next = new Map<string, Way>(), shot = t === ready;
        for (const w of ways) {
            const foe = kiteFoeStep(w.me, w.foe, o.size, o.canStep), hit = kiteTouches(w.me, foe, o.size) ? 10 : 0;
            for (const me of shot ? [w.me] : kiteReach(w.me, o.canStep)) {
                const gap = kiteGap(me, foe, o.size);
                // A tile far from the monster costs the walk back, and one beside it the next hit.
                const cost = w.cost + hit + (gap <= 1 ? 3 : gap < KITE_SAFE_GAP ? 1 : 0) + Math.max(0, gap - o.range) * 2 + (me.x === w.me.x && me.z === w.me.z ? 0 : 0.1);
                const key = `${me.x},${me.z},${foe.x},${foe.z}`, old = next.get(key);
                if (!old || cost < old.cost) next.set(key, { first: t === 0 ? me : w.first, me, foe, cost });
            }
        }
        ways = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, KITE_WIDTH * 4);
    }
    return ways[0]!.first;
}

/** Whether a shot now is safe: the monster is not beside the player after its next step. */
export function kiteShotSafe(o: { me: KiteTile; foe: KiteTile; size: number; canStep: CanStep }): boolean {
    return !kiteTouches(o.me, kiteFoeStep(o.me, o.foe, o.size, o.canStep), o.size);
}

/**
 * Where to stand after this tick, `ready` ticks before the next swing, for a monster that must not stand beside the player between
 * two swings. The monster comes back to the player in the swing tick: a player that runs to it meets it on the way, stands inside it
 * and strikes nothing, because the client takes the way to its old tile. Undefined: strike now.
 */
export function kiteStrike(o: { me: KiteTile; foe: KiteTile; size: number; ready: number; canStep: CanStep; foeStep?: CanStep; home?: KiteTile }): KiteTile | undefined {
    if (o.ready <= 1) return undefined;
    type Way = { first: KiteTile; me: KiteTile; foe: KiteTile; cost: number };
    let ways: Way[] = [{ first: o.me, me: o.me, foe: o.foe, cost: 0 }];
    for (let t = 1; t <= o.ready; t++) {
        const next = new Map<string, Way>();
        for (const w of ways) {
            const foe = kiteFoeStep(w.me, w.foe, o.size, o.foeStep ?? o.canStep), beside = kiteTouches(w.me, foe, o.size);
            if (t === o.ready) {
                next.set(`${next.size}`, { ...w, foe, cost: w.cost + (kiteBeside(w.me, foe, o.size, o.foeStep ?? o.canStep) ? 0 : 25) });
                continue;
            }
            const cost = w.cost + (beside ? 10 : 0);
            for (const me of kiteReach(w.me, o.canStep)) {
                const far = cost + (me.x === w.me.x && me.z === w.me.z ? 0 : 0.1), key = `${me.x},${me.z},${foe.x},${foe.z}`, old = next.get(key);
                if (!old || far < old.cost) next.set(key, { first: t === 1 ? me : w.first, me, foe, cost: far });
            }
        }
        // Prefer an extra step towards the refill point, but never at the cost of another tick beside the monster.
        const score = (w: Way) => w.cost + (o.home ? Math.min(5, (Math.abs(w.me.x - o.home.x) + Math.abs(w.me.z - o.home.z)) * 0.2) : 0);
        ways = [...next.values()].sort((a, b) => score(a) - score(b)).slice(0, KITE_WIDTH * 8);
    }
    return ways[0]!.first;
}

/** The first one or two steps towards a tile beside the monster, or undefined when there is none within `steps`. */
export function kiteWay(o: { me: KiteTile; foe: KiteTile; size: number; canStep: CanStep; foeStep?: CanStep; steps?: number; singleStep?: boolean }): KiteTile | undefined {
    const seen = new Set([`${o.me.x},${o.me.z}`]);
    let edge: { at: KiteTile; way: KiteTile[] }[] = [{ at: o.me, way: [] }];
    for (let n = 0; n <= (o.steps ?? 12) && edge.length; n++) {
        const end = edge.find(e => kiteBeside(e.at, o.foe, o.size, o.foeStep ?? o.canStep));
        if (end) return end.way[o.singleStep ? 0 : 1] ?? end.way[0] ?? o.me;
        edge = edge.flatMap(e => STEPS.flatMap(([dx, dz]) => {
            const at = { x: e.at.x + dx, z: e.at.z + dz }, key = `${at.x},${at.z}`;
            if (seen.has(key) || !o.canStep(e.at.x, e.at.z, dx, dz)) return [];
            seen.add(key);
            return [{ at, way: [...e.way, at] }];
        }));
    }
    return undefined;
}

/** Ticks with no shot after which the other of two attackers is the target. */
const STALL_TICKS = 6;

/**
 * The monster to shoot when more than one is near. The server refuses a shot at any but the one that fights the account
 * (player_combat.rs2: "I'm already under attack"), so a monster that hunts the account comes before the target.
 */
export function kiteTarget<T extends { index: number; distance: number }>(o: { current: number; foes: readonly T[]; hunts: (foe: T) => boolean; sinceShot: number }): T | undefined {
    const current = o.foes.find(f => f.index === o.current);
    const hunters = o.foes.filter(o.hunts).sort((a, b) => a.distance - b.distance);
    if (!hunters.length) return current;
    if (current && hunters.includes(current) && (hunters.length === 1 || o.sinceShot < STALL_TICKS)) return current;
    return hunters.find(f => f.index !== o.current) ?? current;
}
