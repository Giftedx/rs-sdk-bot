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
/** The two goutweed crates (oploc1 eadgar_crate_goutweed) and the tile north of the west one, where the take is. */
export const GOUTWEED_CRATE = { id: 3822, x: 2856, z: 10074 };
export const CRATE_TILE: Tile = { x: 2856, z: 10075 };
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
    from: Tile; goal: Tile; guards: readonly TrackedGuard[]; canStep: CanStep; step?: number; horizon?: number;
    box?: { x0: number; x1: number; z0: number; z1: number };
    /**
     * NPC tiles (x*65536+z) that no tick may pass through: a 2-tile move whose middle tile could be one of them is
     * refused, because the client picks the middle tile of a 2-tile click and the server then stops the player there.
     */
    noVia?: ReadonlySet<number>;
}): CratePlan | null {
    const step = o.step ?? 2, horizon = o.horizon ?? 60;
    const box = o.box ?? { x0: SQUARE.x + 24, x1: SQUARE.x + 56, z0: SQUARE.z + 20, z1: SQUARE.z + 50 };
    const danger: Set<number>[] = [];
    const dz = (j: number) => danger[j] ?? (danger[j] = dangerAt(o.guards, j));
    const key = (t: Tile) => t.x * 65536 + t.z;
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
                    const goal = nk === key(o.goal);
                    if (robust && !goal && dz(j + 1).has(nk)) continue;
                    next.set(nk, k);
                }
            }
            back.push(next);
            if (next.has(key(o.goal))) {
                const tiles: Tile[] = [];
                let at = key(o.goal);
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
