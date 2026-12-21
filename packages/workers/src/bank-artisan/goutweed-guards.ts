// The patrol guards of the Troll Stronghold storeroom (Eadgar's Ruse goutweed crate), and a walk that times them.
//
// Server rules (vendor/rs-sdk/server/content/scripts/quests/quest_eadgar):
// - troll_sguard1-8 (npc 1142-1149) walk fixed patrol points with no pause (quest_eadgar.npc defaultmode=patrol).
//   Each tick an npc runs its timer first and moves after (Npc.ts turn: processTimers, then processMovementInteraction).
//   A move steps toward the next point: the diagonal if open, else the x step, else the z step
//   (PathingEntity.ts validateAndAdvanceStep). At its point it takes the next point and moves in the same tick
//   (Npc.ts patrolMode).
// - ai_timer,_troll_sguard (timer=1) knocks out a player on the guard's tile, 1 tile ahead, or 2 tiles ahead while the
//   guard is not on its point. "Ahead" is coord_direction toward the point: north or south when |dz| > |dx|, else east
//   or west; on the point the last direction holds.
// - Npcs take their turn before players move (World.ts processNpcs, then processPlayers). So a guard's check in tick
//   t+1 sees the player where the state of tick t shows it, and the guard where that state shows it. A walk is safe
//   when no state shows the player on a danger tile of a guard in the same state.
// - A player with a take, knock-out or teleport queued is not knocked out again (proc troll_guard_attack).

export interface Tile { x: number; z: number }
/** One step of `dx`, `dz` from x, z on level 0 is open to a size-1 walker (rsmod canTravel, NORMAL collision). */
export type CanStep = (x: number, z: number, dx: number, dz: number) => boolean;

const SQUARE = { x: 44 * 64, z: 157 * 64 };
const local = (lx: number, lz: number): Tile => ({ x: SQUARE.x + lx, z: SQUARE.z + lz });
/** quest_eadgar.npc patrol1..n of troll_sguard1-8, by npc id (npc.pack 1142-1149). */
export const GUARD_PATROLS: Readonly<Record<number, readonly Tile[]>> = {
    1142: [local(34, 44), local(43, 44), local(43, 41), local(34, 41)],
    1143: [local(34, 41), local(34, 38), local(39, 38), local(39, 41)],
    1144: [local(39, 41), local(39, 38), local(43, 38), local(43, 41)],
    1145: [local(34, 38), local(38, 38), local(38, 34), local(36, 34), local(36, 30), local(34, 30)],
    1146: [local(45, 32), local(47, 32), local(44, 29), local(45, 29), local(48, 32), local(48, 37), local(45, 37)],
    1147: [local(39, 34), local(36, 34), local(36, 30), local(34, 30), local(34, 27), local(37, 27), local(37, 29), local(39, 29)],
    1148: [local(42, 28), local(42, 34), local(39, 34), local(39, 28)],
    1149: [local(48, 37), local(48, 32), local(45, 29), local(44, 29), local(47, 32), local(45, 32), local(45, 37)],
};
/** The two goutweed crates (oploc1 eadgar_crate_goutweed, m44_157.jm2) and their adjacent stand tiles. */
export const GOUTWEED_CRATE = { id: 3822, x: 2856, z: 10074 };
export const GOUTWEED_CRATE_EAST = { id: 3822, x: 2857, z: 10074 };
export const CRATE_TILE: Tile = { x: 2856, z: 10075 };
export interface CrateTarget {
    tile: Tile;
    crate: { id: number; x: number; z: number };
    /** True when standing on `tile` interacts on arrival via 1-tick running OpLoc without touching SLEEPING_GUARD. */
    preClick?: boolean;
}
/** Reachable tiles adjacent to either goutweed crate (0-step immediate take). */
export const GOUTWEED_CRATE_TARGETS: readonly CrateTarget[] = [
    { tile: { x: 2858, z: 10074 }, crate: GOUTWEED_CRATE_EAST },
    { tile: CRATE_TILE, crate: GOUTWEED_CRATE },
    { tile: { x: 2855, z: 10074 }, crate: GOUTWEED_CRATE },
];
/**
 * Tiles within one running tick (<=2 steps) of a crate-adjacent tile where client `routeToLoc` cannot pick
 * SLEEPING_GUARD (2857,10075): West crate (2856,10074) has no guard-adjacent cardinal side, and East crate
 * (2857,10074) from x>=2858, z<=10074 is strictly closer in Manhattan distance to (2858,10074) than (2857,10075).
 */
export const GOUTWEED_PRECLICK_TARGETS: readonly CrateTarget[] = [
    ...GOUTWEED_CRATE_TARGETS,
    { tile: { x: 2859, z: 10074 }, crate: GOUTWEED_CRATE_EAST, preClick: true },
    { tile: { x: 2860, z: 10074 }, crate: GOUTWEED_CRATE_EAST, preClick: true },
    { tile: { x: 2856, z: 10076 }, crate: GOUTWEED_CRATE, preClick: true },
    { tile: { x: 2855, z: 10076 }, crate: GOUTWEED_CRATE, preClick: true },
    { tile: { x: 2855, z: 10077 }, crate: GOUTWEED_CRATE, preClick: true },
    { tile: { x: 2855, z: 10075 }, crate: GOUTWEED_CRATE, preClick: true },
    { tile: { x: 2854, z: 10075 }, crate: GOUTWEED_CRATE, preClick: true },
    { tile: { x: 2854, z: 10074 }, crate: GOUTWEED_CRATE, preClick: true },
    { tile: { x: 2853, z: 10074 }, crate: GOUTWEED_CRATE, preClick: true },
];
/** Where troll_guard_teleport puts a knocked-out player (0_44_157_49_40). */
export const KNOCKOUT_TILE: Tile = local(49, 40);

const DIRS: readonly Tile[] = [{ x: 0, z: 1 }, { x: 1, z: 0 }, { x: 0, z: -1 }, { x: -1, z: 0 }]; // ^exact_north..west

/** coord_procs.rs2 coord_direction: 0 north, 1 east, 2 south, 3 west. */
export function coordDirection(from: Tile, to: Tile): number {
    const dx = to.x - from.x, dz = to.z - from.z;
    if (Math.abs(dz) > Math.abs(dx)) return dz > 0 ? 0 : 2;
    return dx > 0 ? 1 : 3;
}

/** A guard at the end of a tick: its tile, the point it walks to, and the direction its next check looks. */
export interface GuardStep { x: number; z: number; dest: number; dir: number }

/**
 * The loop of a patrol, one entry per tick, from the guard on its first point. Entry k is the guard at the end of
 * tick k; `dangerOf(entry)` is the tiles its check in tick k+1 covers.
 */
export function patrolLoop(points: readonly Tile[], canStep: CanStep, maxTicks = 2000): GuardStep[] {
    let x = points[0]!.x, z = points[0]!.z, dest = 0, dir = 0;
    const out: GuardStep[] = [];
    const seen = new Map<string, number>();
    for (let t = 0; t < maxTicks; t++) {
        const key = `${x},${z},${dest},${dir}`;
        const at = seen.get(key);
        if (at !== undefined) return out.slice(at);
        seen.set(key, out.length);
        out.push({ x, z, dest, dir });
        // Tick t+1: the timer, then the move.
        const d = points[dest]!;
        if (x !== d.x || z !== d.z) dir = coordDirection({ x, z }, d);
        if (x === d.x && z === d.z) dest = (dest + 1) % points.length;
        const to = points[dest]!;
        const sx = Math.sign(to.x - x), sz = Math.sign(to.z - z);
        if ((sx || sz) && canStep(x, z, sx, sz)) { x += sx; z += sz; }
        else if (sx && canStep(x, z, sx, 0)) x += sx;
        else if (sz && canStep(x, z, 0, sz)) z += sz;
    }
    throw Error(`patrol loop: no cycle in ${maxTicks} ticks`);
}

/** The tiles the check of the tick after `g` covers. */
export function dangerOf(g: GuardStep, points: readonly Tile[]): Tile[] {
    const d = points[g.dest]!;
    const onPoint = g.x === d.x && g.z === d.z;
    const dir = onPoint ? g.dir : coordDirection(g, d);
    const v = DIRS[dir]!;
    const out = [{ x: g.x, z: g.z }, { x: g.x + v.x, z: g.z + v.z }];
    if (!onPoint) out.push({ x: g.x + 2 * v.x, z: g.z + 2 * v.z });
    return out;
}

/** The loop entries that fit the guard's last seen tiles (oldest first); all of them when it fits none. */
export function phasesOf(loop: readonly GuardStep[], seen: readonly Tile[]): number[] {
    if (!seen.length) return [];
    const n = loop.length, last = seen.length - 1;
    const out: number[] = [];
    for (let k = 0; k < n; k++) {
        let ok = true;
        for (let i = 0; i <= last && ok; i++) {
            const e = loop[(k - (last - i) + n * seen.length) % n]!;
            ok = e.x === seen[i]!.x && e.z === seen[i]!.z;
        }
        if (ok) out.push(k);
    }
    return out;
}

/** A guard for the planner: its loop, its points, and the loop entries that fit what the bot saw (now). */
export interface TrackedGuard { loop: readonly GuardStep[]; points: readonly Tile[]; phases: readonly number[] }

/** The danger tiles of all guards `ahead` ticks after now, as x*65536+z keys. Every fitting phase counts. */
export function dangerAt(guards: readonly TrackedGuard[], ahead: number): Set<number> {
    const out = new Set<number>();
    for (const g of guards) {
        for (const k of g.phases) {
            for (const t of dangerOf(g.loop[(k + ahead) % g.loop.length]!, g.points)) out.add(t.x * 65536 + t.z);
        }
    }
    return out;
}

/** A 2-tile move from `a` to `b` (keys) that could pass through a tile of `via`. */
function passesNear(a: number, b: number, via: ReadonlySet<number>): boolean {
    const ax = Math.floor(a / 65536), az = a % 65536, bx = Math.floor(b / 65536), bz = b % 65536;
    if (Math.max(Math.abs(ax - bx), Math.abs(az - bz)) < 2) return false;
    for (const v of via) {
        const vx = Math.floor(v / 65536), vz = v % 65536;
        if (Math.max(Math.abs(ax - vx), Math.abs(az - vz)) === 1 && Math.max(Math.abs(bx - vx), Math.abs(bz - vz)) === 1) return true;
    }
    return false;
}

export interface CratePlan { tiles: Tile[]; ticks: number; robust: boolean }

/**
 * The earliest walk from `from` (the player now) to `goal`, one tile list entry per tick (entry 0 is `from`), that no
 * state puts on a danger tile. `step` is the tiles a tick can move (2 running, 1 walking). A robust plan also keeps
 * each tile before the goal safe one tick longer, so a command that lands a tick late is not a knock-out. Null when
 * no walk within `horizon` ticks is safe.
 */
export function planCrateWalk(o: {
    from: Tile; goal?: Tile; goals?: readonly Tile[]; guards: readonly TrackedGuard[]; canStep: CanStep; step?: number; horizon?: number;
    box?: { x0: number; x1: number; z0: number; z1: number };
    /**
     * NPC tiles (x*65536+z) that no tick may pass through: a 2-tile move whose middle tile could be one of them is
     * refused, because the client picks the middle tile of a 2-tile click and the server then stops the player there.
     */
    noVia?: ReadonlySet<number>;
}): CratePlan | null {
    const goalList = o.goals?.length ? o.goals : o.goal ? [o.goal] : [];
    if (!goalList.length) return null;
    const step = o.step ?? 2, horizon = o.horizon ?? 60;
    const box = o.box ?? { x0: SQUARE.x + 24, x1: SQUARE.x + 56, z0: SQUARE.z + 20, z1: SQUARE.z + 50 };
    const { x0, x1, z0, z1 } = box;
    const w = x1 - x0 + 1, h = z1 - z0 + 1;
    const inBox = (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;

    // Fast flat-grid BFS when from and all goals lie within a bounded box (standard storeroom is 33x31 = 1,023 cells).
    // Preserves exact insertion/tie-breaking order and never caches canStep across separate calls.
    if (w > 0 && h > 0 && w * h <= 65536 && horizon >= 0 && (horizon + 1) * w * h <= 4_000_000 && inBox(o.from.x, o.from.z) && goalList.every(g => inBox(g.x, g.z))) {
        const cells = w * h;
        const fromIdx = (o.from.x - x0) + (o.from.z - z0) * w;
        const isGoal = new Uint8Array(cells);
        for (let gi = 0; gi < goalList.length; gi++) {
            const g = goalList[gi]!;
            isGoal[(g.x - x0) + (g.z - z0) * w] = 1;
        }

        const dangerGrids: (Uint8Array | undefined)[] = new Array(horizon + 2);
        const getDanger = (j: number): Uint8Array => {
            let g = dangerGrids[j];
            if (g) return g;
            g = new Uint8Array(cells);
            const mark = (mx: number, mz: number) => {
                if (mx >= x0 && mx <= x1 && mz >= z0 && mz <= z1) g![(mx - x0) + (mz - z0) * w] = 1;
            };
            for (let gi = 0; gi < o.guards.length; gi++) {
                const guard = o.guards[gi]!;
                const loop = guard.loop, n = loop.length, pts = guard.points, phases = guard.phases;
                for (let pi = 0; pi < phases.length; pi++) {
                    const e = loop[(phases[pi]! + j) % n]!;
                    const d = pts[e.dest]!;
                    const onPoint = e.x === d.x && e.z === d.z;
                    const dir = onPoint ? e.dir : coordDirection(e, d);
                    const vx = dir === 1 ? 1 : dir === 3 ? -1 : 0;
                    const vz = dir === 0 ? 1 : dir === 2 ? -1 : 0;
                    mark(e.x, e.z);
                    mark(e.x + vx, e.z + vz);
                    if (!onPoint) mark(e.x + 2 * vx, e.z + 2 * vz);
                }
            }
            dangerGrids[j] = g;
            return g;
        };

        if (getDanger(0)[fromIdx]!) return null;

        const noViaLen = o.noVia?.size ?? 0;
        const noViaX = noViaLen ? new Int32Array(noViaLen) : null;
        const noViaZ = noViaLen ? new Int32Array(noViaLen) : null;
        if (o.noVia && noViaLen > 0) {
            let vi = 0;
            for (const v of o.noVia) { noViaX![vi] = Math.floor(v / 65536); noViaZ![vi] = v % 65536; vi++; }
        }
        const blockedByNoVia = (ax: number, az: number, bx: number, bz: number): boolean => {
            if (!noViaLen) return false;
            const dx = ax > bx ? ax - bx : bx - ax;
            const dz = az > bz ? az - bz : bz - az;
            if (dx < 2 && dz < 2) return false;
            for (let vi = 0; vi < noViaLen; vi++) {
                const vx = noViaX![vi]!, vz = noViaZ![vi]!;
                const adx = ax > vx ? ax - vx : vx - ax, adz = az > vz ? az - vz : vz - az;
                if ((adx === 1 && adz <= 1) || (adz === 1 && adx <= 1)) {
                    const bdx = bx > vx ? bx - vx : vx - bx, bdz = bz > vz ? bz - vz : vz - bz;
                    if ((bdx === 1 && bdz <= 1) || (bdz === 1 && bdx <= 1)) return true;
                }
            }
            return false;
        };

        // Cache per-cell reachable destinations (after step-bounded collision flood and noVia filter) for this call.
        const reachCache: (Int32Array | undefined)[] = new Array(cells);
        const reachStamp = new Uint32Array(cells);
        const reachList = new Int32Array(cells);
        let frontA = new Int32Array(cells);
        let frontB = new Int32Array(cells);
        let reachGen = 0;

        const getReach = (cell: number): Int32Array => {
            const cached = reachCache[cell];
            if (cached) return cached;
            const gen = ++reachGen;
            reachStamp[cell] = gen;
            let rLen = 0;
            reachList[rLen++] = cell;
            frontA[0] = cell;
            let fLen = 1;
            const sx0 = x0 + (cell % w), sz0 = z0 + ((cell / w) | 0);
            for (let s = 0; s < step && fLen > 0; s++) {
                let nfLen = 0;
                for (let fi = 0; fi < fLen; fi++) {
                    const fc = frontA[fi]!;
                    const fx = x0 + (fc % w), fz = z0 + ((fc / w) | 0);
                    for (let ddx = -1; ddx <= 1; ddx++) {
                        const nx = fx + ddx;
                        if (nx < x0 || nx > x1) continue;
                        for (let ddz = -1; ddz <= 1; ddz++) {
                            if (!ddx && !ddz) continue;
                            const nz = fz + ddz;
                            if (nz < z0 || nz > z1) continue;
                            const nc = (nx - x0) + (nz - z0) * w;
                            if (reachStamp[nc] === gen) continue;
                            if (!o.canStep(fx, fz, ddx, ddz)) continue;
                            reachStamp[nc] = gen;
                            frontB[nfLen++] = nc;
                            if (!noViaLen || !blockedByNoVia(sx0, sz0, nx, nz)) reachList[rLen++] = nc;
                        }
                    }
                }
                const tmp = frontA; frontA = frontB; frontB = tmp;
                fLen = nfLen;
            }
            const out = reachList.slice(0, rLen);
            reachCache[cell] = out;
            return out;
        };

        const visitedLayer = new Int32Array(cells);
        const parent = new Int32Array((horizon + 1) * cells);
        let curLayer = new Int32Array(cells);
        let nextLayer = new Int32Array(cells);

        for (let pass = 0; pass < 2; pass++) {
            const robust = pass === 0;
            visitedLayer.fill(-1);
            visitedLayer[fromIdx] = 0;
            parent[fromIdx] = -1;
            curLayer[0] = fromIdx;
            let curLen = 1;
            for (let j = 1; j <= horizon; j++) {
                const dj = getDanger(j);
                const dj1 = robust ? getDanger(j + 1) : null;
                const pOff = j * cells;
                let nextLen = 0;
                for (let li = 0; li < curLen; li++) {
                    const k = curLayer[li]!;
                    const reach = getReach(k);
                    for (let ri = 0; ri < reach.length; ri++) {
                        const nk = reach[ri]!;
                        if (visitedLayer[nk] === j || dj[nk]!) continue;
                        if (dj1 && !isGoal[nk] && dj1[nk]!) continue;
                        visitedLayer[nk] = j;
                        parent[pOff + nk] = k;
                        if (isGoal[nk]) {
                            const tiles: Tile[] = new Array(j + 1);
                            let at = nk;
                            for (let i = j; i >= 0; i--) {
                                tiles[i] = { x: x0 + (at % w), z: z0 + ((at / w) | 0) };
                                at = parent[i * cells + at]!;
                            }
                            return { tiles, ticks: j, robust };
                        }
                        nextLayer[nextLen++] = nk;
                    }
                }
                if (nextLen === 0) break;
                const tmp = curLayer; curLayer = nextLayer; nextLayer = tmp;
                curLen = nextLen;
            }
        }
        return null;
    }

    const danger: Set<number>[] = [];
    const dz = (j: number) => danger[j] ?? (danger[j] = dangerAt(o.guards, j));
    const key = (t: Tile) => t.x * 65536 + t.z;
    const goalKeys = new Set(goalList.map(key));
    for (const robust of [true, false]) {
        if (dz(0).has(key(o.from))) return null;
        let layer = new Map<number, number>([[key(o.from), -1]]);
        const back: Map<number, number>[] = [layer];
        for (let j = 1; j <= horizon; j++) {
            const next = new Map<number, number>();
            for (const k of layer.keys()) {
                const x = Math.floor(k / 65536), z = k % 65536;
                // Every tile within `step` open steps, by a small flood.
                let front = [{ x, z }];
                const reach = new Set<number>([k]);
                for (let s = 0; s < step; s++) {
                    const nf: Tile[] = [];
                    for (const t of front) for (let ddx = -1; ddx <= 1; ddx++) for (let ddz = -1; ddz <= 1; ddz++) {
                        if (!ddx && !ddz) continue;
                        const nx = t.x + ddx, nz = t.z + ddz, nk = nx * 65536 + nz;
                        if (reach.has(nk) || nx < box.x0 || nx > box.x1 || nz < box.z0 || nz > box.z1) continue;
                        if (!o.canStep(t.x, t.z, ddx, ddz)) continue;
                        reach.add(nk);
                        nf.push({ x: nx, z: nz });
                    }
                    front = nf;
                }
                for (const nk of reach) {
                    if (next.has(nk) || dz(j).has(nk)) continue;
                    if (o.noVia?.size && passesNear(k, nk, o.noVia)) continue;
                    const goal = goalKeys.has(nk);
                    if (robust && !goal && dz(j + 1).has(nk)) continue;
                    next.set(nk, k);
                }
            }
            back.push(next);
            let hitGoal = -1;
            for (const gk of goalKeys) { if (next.has(gk)) { hitGoal = gk; break; } }
            if (hitGoal >= 0) {
                const tiles: Tile[] = [];
                let at = hitGoal;
                for (let i = j; i >= 0; i--) {
                    tiles.unshift({ x: Math.floor(at / 65536), z: at % 65536 });
                    at = back[i]!.get(at)!;
                }
                return { tiles, ticks: j, robust };
            }
            layer = next;
            if (!layer.size) break;
        }
    }
    return null;
}
