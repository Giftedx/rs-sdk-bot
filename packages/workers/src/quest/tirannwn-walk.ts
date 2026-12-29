// Walks through Tirannwn (Isafdar). The world router leaves the region out: its crossings are loc clicks, and its pits,
// woodsprings and tripwires trigger on their tiles (vendor/rs-sdk/server/content/scripts/quests/quest_regicide/scripts/
// regicide_zones.rs2, quest_regicide.rs2). planTirannwn finds a leg from any tile, and tirannwnWalker walks a leg.
// A leg is a list of "x,z" waypoints and "K:loc:from>to" crossings: C a dense forest, L a log, J a pit, P a woodspring,
// W a tripwire.
import { loadPathfinding } from '../../../core/src/pathcache';
import { canTravelDirect, resolveDirectCollisionGrid } from '../../../core/src/wasm-grid';
import { pitTop } from './regicide-place';

export type Point = { readonly x: number; readonly z: number };
/** One step from a tile, as the server allows it with no trap. */
export type CanStep = (x: number, z: number, dx: number, dz: number) => boolean;
type Kind = 'C' | 'L' | 'J' | 'P' | 'W';
type Crossing = { readonly kind: Kind; readonly loc: Point; readonly from: Point; readonly to: Point };

const key = (x: number, z: number): number => x * 16384 + z;
const pt = (x: number, z: number): Point => ({ x, z });

/** The southwest tiles of the locs of the server maps m33_48 to m37_50, by the way that they cross. */
const FOREST_EAST = [[2165, 3189], [2227, 3218], [2230, 3218], [2231, 3248], [2232, 3148], [2233, 3218], [2234, 3248], [2235, 3148],
    [2236, 3218], [2237, 3248], [2238, 3148], [2266, 3191], [2269, 3191], [2272, 3191]] as const;
const FOREST_NORTH = [[2173, 3156], [2187, 3163], [2187, 3166], [2187, 3169], [2216, 3161], [2216, 3164], [2216, 3167], [2278, 3223],
    [2278, 3226], [2278, 3229], [2302, 3214], [2302, 3217], [2302, 3220], [2302, 3223]] as const;
const WIRE_EAST = [[2251, 3168], [2285, 3188]] as const;
const WIRE_NORTH = [[2215, 3154], [2220, 3153], [2294, 3243]] as const;
const PIT_CENTRES = [[2209, 3203], [2267, 3203], [2274, 3174], [2277, 3262]] as const;
/** The loc, the tile before it, the tile past it and the two trap tiles. */
const WOODSPRINGS = [
    [2181, 3209, 2181, 3208, 2181, 3212, 2181, 3210, 2181, 3211], [2200, 3169, 2199, 3169, 2202, 3169, 2200, 3169, 2201, 3169],
    [2235, 3181, 2234, 3181, 2238, 3181, 2236, 3181, 2237, 3181], [2257, 3227, 2256, 3227, 2259, 3227, 2257, 3227, 2258, 3227],
    [2275, 3163, 2274, 3163, 2277, 3163, 2275, 3163, 2276, 3163], [2295, 3214, 2295, 3213, 2295, 3217, 2295, 3214, 2295, 3215],
] as const;
/** The loc at each end of a log, the tiles where the walk starts and ends, and the id of the loc. A log lies on a bridge level, so
 *  the client can leave it out of its list, and the server takes the click only with the right id. */
const LOGS = [[2197, 3237, 2196, 3237, 2201, 3237, 2202, 3237, 3931], [2259, 3250, 2258, 3250, 2263, 3250, 2264, 3250, 3932], [2290, 3233, 2290, 3232, 2290, 3238, 2290, 3239, 3933]] as const;
const logId = (x: number, z: number): number | undefined => LOGS.find(l => (l[0] === x && l[1] === z) || (l[4] === x && l[5] === z))?.[8];

function crossings(): Crossing[] {
    const out: Crossing[] = [];
    const both = (kind: Kind, loc: Point, a: Point, b: Point, locBack = loc) => out.push({ kind, loc, from: a, to: b }, { kind, loc: locBack, from: b, to: a });
    for (const [x, z] of FOREST_EAST) both('C', pt(x, z), pt(x - 1, z + 1), pt(x + 2, z + 1));
    for (const [x, z] of FOREST_NORTH) both('C', pt(x, z), pt(x + 1, z - 1), pt(x + 1, z + 2));
    for (const [x, z] of WIRE_EAST) both('W', pt(x, z), pt(x - 1, z), pt(x + 2, z));
    for (const [x, z] of WIRE_NORTH) both('W', pt(x, z), pt(x, z - 1), pt(x, z + 2));
    for (const [x, z] of PIT_CENTRES) for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
        both('J', pt(x - dx, z - dz), pt(x - 2 * dx, z - 2 * dz), pt(x + 2 * dx, z + 2 * dz), pt(x + dx, z + dz));
    }
    for (const [x, z, ax, az, bx, bz] of WOODSPRINGS) both('P', pt(x, z), pt(ax, az), pt(bx, bz));
    for (const [x, z, ax, az, x2, z2, bx, bz] of LOGS) both('L', pt(x, z), pt(ax, az), pt(bx, bz), pt(x2, z2));
    return out;
}
const CROSSINGS = crossings();
const FROM = Map.groupBy(CROSSINGS, c => key(c.from.x, c.from.z));

/** The tiles that trigger a trap, and those that a crossing must not start or end on. */
export const TIRANNWN_TRAPS: ReadonlySet<number> = new Set([
    ...PIT_CENTRES.flatMap(([x, z]) => [-1, 0, 1].flatMap(dx => [-1, 0, 1].map(dz => key(x + dx, z + dz)))),
    ...[...WIRE_EAST, ...WIRE_NORTH].flatMap(([x, z]) => [key(x, z), key(x + 1, z), key(x, z + 1)]),
    ...WOODSPRINGS.flatMap(w => [key(w[6], w[7]), key(w[8], w[9])]),
]);

/** Half ticks: a run is two tiles a tick. A tripwire fails 40 times in 100 at Agility 99, for 10 damage and poison. */
const COST: Readonly<Record<Kind, number>> = { C: 12, L: 24, J: 10, P: 24, W: 18 };
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** A waypoint lies at most this far from the one before it, so the client routes to it in one click. */
const HOP = 18;
/** A path of the client can be this much longer than the shortest one, because it starts one tile beside the waypoint. */
const SLACK = 2;

function flood(can: CanStep, from: Point, radius: number): Map<number, number> {
    const dist = new Map([[key(from.x, from.z), 0]]), queue: Point[] = [from];
    for (let head = 0; head < queue.length; head++) {
        const at = queue[head]!, d = dist.get(key(at.x, at.z))!;
        for (const [dx, dz] of DIRS) {
            const x = at.x + dx, z = at.z + dz, k = key(x, z);
            if (dist.has(k) || Math.abs(x - from.x) > radius || Math.abs(z - from.z) > radius || !can(at.x, at.z, dx, dz)) continue;
            dist.set(k, d + 1);
            queue.push({ x, z });
        }
    }
    return dist;
}

/** The waypoints of a tile path. No path between two of them that the client can take touches a trap tile. */
function waypoints(can: CanStep, path: readonly Point[]): Point[] {
    const out: Point[] = [];
    for (let i = 0; i < path.length - 1;) {
        let j = i + 1;
        const traps = [...TIRANNWN_TRAPS].filter(t => Math.abs(Math.floor(t / 16384) - path[i]!.x) <= HOP + SLACK && Math.abs(t % 16384 - path[i]!.z) <= HOP + SLACK);
        const a = flood(can, path[i]!, HOP + SLACK);
        for (let k = Math.min(path.length - 1, i + HOP); k > i + 1; k--) {
            const direct = a.get(key(path[k]!.x, path[k]!.z));
            if (direct === undefined || direct < k - i) continue;
            const b = traps.length ? flood(can, path[k]!, HOP + SLACK) : undefined;
            if (traps.some(t => (a.get(t) ?? Infinity) + (b!.get(t) ?? Infinity) <= direct + SLACK)) continue;
            j = k;
            break;
        }
        out.push(path[j]!);
        i = j;
    }
    return out;
}

/** The leg from `from` to a tile within `tol` of `to`: '' when it stands there, undefined when no way leads there. */
export function planTirannwn(can: CanStep, from: Point, to: Point, tol = 1): string | undefined {
    const best = new Map<number, number>([[key(from.x, from.z), 0]]), back = new Map<number, { at: Point; by?: Crossing }>();
    // The costs are small whole numbers, so a list of tiles for each cost is the queue.
    const lists: Point[][] = [[from]];
    let end: Point | undefined;
    for (let cost = 0; cost < lists.length && !end; cost++) {
        for (const at of lists[cost] ?? []) {
            if (best.get(key(at.x, at.z)) !== cost) continue;
            if (Math.max(Math.abs(at.x - to.x), Math.abs(at.z - to.z)) <= tol) { end = at; break; }
            const visit = (n: Point, extra: number, by?: Crossing) => {
                const k = key(n.x, n.z), d = cost + extra;
                if (d >= (best.get(k) ?? Infinity)) return;
                best.set(k, d);
                back.set(k, { at, by });
                (lists[d] ??= []).push(n);
            };
            for (const [dx, dz] of DIRS) if (!TIRANNWN_TRAPS.has(key(at.x + dx, at.z + dz)) && can(at.x, at.z, dx, dz)) visit(pt(at.x + dx, at.z + dz), 1);
            for (const c of FROM.get(key(at.x, at.z)) ?? []) visit(c.to, COST[c.kind], c);
        }
    }
    if (!end) return undefined;
    const parts: string[] = [];
    let path: Point[] = [end];
    const walked = () => waypoints(can, path.reverse()).map(p => `${p.x},${p.z}`);
    for (let at = end; ;) {
        const step = back.get(key(at.x, at.z));
        if (step && !step.by) { path.push(step.at); at = step.at; continue; }
        parts.unshift(...walked());
        if (!step) return parts.join(' ');
        const { kind, loc } = step.by!;
        parts.unshift(`${kind}:${loc.x},${loc.z}:${step.at.x},${step.at.z}>${at.x},${at.z}`);
        path = [at = step.at];
    }
}

/** The step rule of the server's collision map on the ground floor. */
export async function groundSteps(): Promise<CanStep> {
    await loadPathfinding();
    const direct = resolveDirectCollisionGrid(await import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder'));
    if (!direct) throw Error('no collision grid for Tirannwn');
    return (x, z, dx, dz) => canTravelDirect(direct, 0, x, z, dx, dz);
}

// A failed pit jump (Agility below 68, regicide_pitfall_falldown) costs 15 Hitpoints and drops the bot into a pit by z 9656.
// Spikes block each pit tile, so the bot climbs the hand hold of the tile where it lands (regicide_trap_hand_holds): out
// on the far side after a jump south, and on the near side after a jump north, where it jumps again.
const HAND_HOLDS = 3927;
const PIT_FALLS = 8;
const LOC_IDS: Readonly<Record<Kind, readonly number[]>> = { C: [3937, 3938, 3939, 3998, 3999], L: [3931, 3932, 3933], J: [3925], P: [3922], W: [3921] };

// quest_regicide.rs2 uses p_delay(3) for cross-over and agility_exactmove
// with delay 1 for pit jumps. Input precedes script resumption by one tick.
// The six-tile log also has a mid-crossing pause.
export function crossingRecoveryTicks(kind: string, sent: number | undefined, now: number): number {
    if (sent === undefined) return 0;
    const duration = kind === 'C' ? 5 : kind === 'J' ? 3 : kind === 'L' ? 8 : kind === 'P' ? 6 : kind === 'W' ? 9 : 0;
    const remaining = Math.max(0, sent + duration - now);
    return kind === 'L' || kind === 'P' ? Math.min(1, remaining) : remaining;
}

/** What the walker takes from the quest script (scripts/generated/quest-lib.ts openQuest). */
export interface TirannwnQuest {
    s: { direct(action: any): Promise<unknown> };
    st(): any;
    pos(): any;
    lvl(): number;
    T(): number;
    stats: { retries: number; walkTicks: number };
    findLoc(pred: (l: any) => boolean): any;
    opLoc(l: any, op?: number): Promise<unknown>;
    guard(label: string): Promise<void>;
    fail(why: string): Promise<never>;
    step(label: string, send: () => unknown, ok: () => boolean, ticks?: number, tries?: number): Promise<void>;
    waitTicks(n: number): Promise<void>;
    waitUntil(f: () => boolean, ticks: number): Promise<boolean>;
    dialogOpen(): boolean;
}

/** `clear` ends what holds the bot (a chat page, a scene), and `held` tells that a scene holds it. */
export function tirannwnWalker(q: TirannwnQuest, o: { clear?: () => Promise<void>; held?: () => boolean } = {}) {
    const x = (): number => q.pos()?.worldX ?? 0, z = (): number => q.pos()?.worldZ ?? 0;
    const at = (tx: number, tz: number) => x() === tx && z() === tz;
    const clear = o.clear ?? (async () => {}), held = o.held ?? (() => false);
    const goTo = async (label: string, tx: number, tz: number, running = true, tol = 0) => {
        const nearTarget = () => tol === 0 ? at(tx, tz) : Math.max(Math.abs(x() - tx), Math.abs(z() - tz)) <= tol;
        const rejected = () => q.st()?.opFeedback?.opRejectedCount ?? 0;
        for (let k = 0; k < 5 && !nearTarget(); k++) {
            await q.guard(label);
            await clear();
            // Isafdar crossings (e.g. pit jump J:2267,3204>2267,3201) can still be in server p_delay
            // when goTo starts; wait for !player.delayed so MoveClick is never refused.
            if (q.st()?.player?.delayed) await q.waitUntil(() => !q.st()?.player?.delayed, 5);
            if (k > 0) q.stats.retries++;
            const r0 = rejected();
            await q.s.direct({ type: 'walkTo', x: tx, z: tz, running, reason: 'SDK' });
            let still = 0, p0 = '';
            for (let w = 0; w < 30 && !nearTarget() && still < 2; w++) {
                await q.waitTicks(1);
                if (q.dialogOpen() || held() || rejected() > r0) break;
                const p = `${x()},${z()}`; still = p === p0 ? still + 1 : 0; p0 = p;
            }
        }
        if (!nearTarget()) await q.fail(`walk ${label} to ${tx},${tz}`);
    };
    const climbOut = (label: string) => q.step(label, () => q.opLoc(q.findLoc(l => l.id === HAND_HOLDS && at(l.x, l.z)) ?? { id: HAND_HOLDS, x: x(), z: z() }, 1), () => z() < 9000, 10, 4);
    const outOfPit = async () => { if (pitTop({ x: x(), z: z(), level: q.lvl() })) await climbOut('pit out'); };
    const walkLeg = async (label: string, leg: string) => {
        const t1 = q.T();
        const toks = leg.split(' ').filter(Boolean);
        let pitFalls = 0;
        for (let i = 0; i < toks.length; i++) {
            const tok = toks[i]!;
            const m = tok.match(/^([CLJPW]):(\d+),(\d+):(\d+),(\d+)>(\d+),(\d+)$/);
            if (!m) {
                const [tx, tz] = tok.split(',').map(Number);
                const nextIsWalk = i + 1 < toks.length && !/^[CLJPW]:/.test(toks[i + 1]!);
                await goTo(label, tx!, tz!, true, nextIsWalk ? 1 : 0);
                continue;
            }
            const k = m[1] as Kind, [lx, lz, fx, fz, dx, dz] = m.slice(2).map(Number) as [number, number, number, number, number, number];
            await goTo(label, fx, fz);
            // Step over W at any HP. Walking into it guarantees both hits and poison.
            let sent: number | undefined;
            await q.step(`${label} ${tok}`, async () => {
                await clear();
                if (at(dx, dz)) return;
                const l = q.findLoc(o => o.x === lx && o.z === lz && LOC_IDS[k].includes(o.id)) ?? { id: (k === 'L' ? logId(lx, lz) : undefined) ?? LOC_IDS[k][0]!, x: lx, z: lz };
                sent = q.T();
                return q.opLoc(l, 1);
            // The woodspring trap rolls stat_random(agility, 30, 155) on 256 (quest_regicide.rs2:32): 46 in 100 at
            // Agility 69 and 60 in 100 at 99, so four tries fail 1 run in 12. A failed try leaves the bot on its tile.
            }, () => at(dx, dz) || (k === 'J' && z() > 9000), k === 'P' ? 5 : 14, k === 'P' ? 12 : 4);
            if (!at(dx, dz)) {
                console.log(`PIT fell ${tok} fall ${++pitFalls}`);
                if (pitFalls >= PIT_FALLS) await q.fail(`${pitFalls} falls into the pits, ${label}`);
                await climbOut(`${label} pit out`);
                if (!at(dx, dz)) {
                    i--;
                    continue;
                }
            }
            if (i + 1 < toks.length) {
                const remaining = crossingRecoveryTicks(k, sent, q.T());
                if (remaining) await q.waitTicks(remaining);
            }
        }
        q.stats.walkTicks += q.T() - t1;
    };
    return { goTo, outOfPit, walkLeg };
}
