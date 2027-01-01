// Sheep Herder push planner (scripts/generated/quest-sheepherder.ts). Pure functions; the script injects collision.
//
// Server rules (vendor/rs-sdk/server/content/scripts/quests/quest_sheepherder/scripts/npcs/diseased_sheep.rs2 and the engine):
// - A prod (opnpc1) starts with p_arrivedelay: it fires in the tick of the op when the bot did not move in that tick or
//   the tick before, else one tick later (PlayerOps.ts P_ARRIVEDELAY: lastMovement = move tick + 1).
// - The prod pushes the sheep one tile away from the bot, on the x or z axis only (coord_direction), with npc_walk. The
//   sheep takes that step in the NPC phase of the next tick (World.ts: client input, then NPCs, then players).
// - An op that arrives while the bot is delayed is dropped (OpNpcHandler.ts).
// - A prod while the sheep stands in the gate zone makes it jump into the pen.
// So on a straight line a prod fires every 2 ticks: the next op goes out in the tick after a prod fires, the sheep steps
// away in that tick's NPC phase, the bot steps up behind it and the prod fires one tick later.

export interface Tile { x: number; z: number }
export type Dir = readonly [number, number];
export type CanStep = (x: number, z: number, dx: number, dz: number) => boolean;
export type IsOpen = (x: number, z: number) => boolean;

export const DIRS: readonly Dir[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const inPen = (x: number, z: number): boolean => x >= 2595 && x <= 2609 && z >= 3351 && z <= 3364;
export const inGateZone = (x: number, z: number): boolean => x >= 2592 && x <= 2594 && z >= 3360 && z <= 3363;
export const tileKey = (x: number, z: number): number => x * 10000 + z;
const same = (a: Tile, b: Tile): boolean => a.x === b.x && a.z === b.z;

/** The push collision: a step is open when the map allows it and neither tile is a door tile (the route map masks
 * doors as open, but a closed door stops the bot and the sheep; the Fishing Guild door at 2611,3394 is one). */
export function pushCollision(can: CanStep, doors: ReadonlySet<number>): CanStep {
    return (x, z, dx, dz) => !doors.has(tileKey(x, z)) && !doors.has(tileKey(x + dx, z + dz)) && can(x, z, dx, dz);
}

/** Ticks of one push on a straight line, and the extra tick of a turn (the bot walks to the new side, then waits out
 * p_arrivedelay). */
export const PUSH_TICKS = 2, TURN_TICKS = 1;

/** The fastest push path from the sheep's tile to the gate zone, as the list of tiles the sheep stands on: least
 * PUSH_TICKS per push plus TURN_TICKS per change of direction. A push in direction d needs the sheep's step, the bot's
 * tile behind it (open, outside the pen) and the bot's step onto the sheep's tile. `occ` holds tiles of other NPCs
 * that block the sheep's next tile or the bot's tile. `lastDir` is the direction of the prod before this one. `players`
 * holds tiles of other players: they block the sheep (Npc.ts PLAYER_OCC), and the bot can share their tile. */
export function pushPath(sx: number, sz: number, can: CanStep, open: IsOpen, occ: ReadonlySet<number> = new Set(), lastDir: Dir | null = null, players: ReadonlySet<number> = new Set()): Tile[] | null {
    // State: tile and the direction of the push that reached it (4 = none). Costs are small integers: a bucket queue.
    const sk = (k: number, d: number) => k * 5 + d;
    const dirOf = (d: Dir | null) => (d ? DIRS.findIndex(e => e[0] === d[0] && e[1] === d[1]) : 4);
    const best = new Map<number, number>(), prev = new Map<number, number>();
    const start = sk(tileKey(sx, sz), dirOf(lastDir));
    best.set(start, 0);
    prev.set(start, -1);
    const buckets: number[][] = [[start]];
    for (let cost = 0; cost < buckets.length; cost++) {
        for (const st of buckets[cost] ?? []) {
            if (best.get(st) !== cost) continue;
            const k = Math.floor(st / 5), dIn = st % 5, x = Math.floor(k / 10000), z = k % 10000;
            if (inGateZone(x, z)) {
                const path: Tile[] = [];
                for (let s = st; s !== -1; s = prev.get(s)!) { const t = Math.floor(s / 5); path.push({ x: Math.floor(t / 10000), z: t % 10000 }); }
                return path.reverse();
            }
            for (let di = 0; di < 4; di++) {
                const [dx, dz] = DIRS[di]!;
                const nx = x + dx, nz = z + dz, bx = x - dx, bz = z - dz;
                if (inPen(nx, nz) || inPen(bx, bz)) continue;
                if (!open(bx, bz) || !can(x, z, dx, dz) || !can(bx, bz, dx, dz)) continue;
                if (occ.has(tileKey(nx, nz)) || occ.has(tileKey(bx, bz)) || players.has(tileKey(nx, nz))) continue;
                const ns = sk(tileKey(nx, nz), di), nc = cost + PUSH_TICKS + (dIn !== 4 && dIn !== di ? TURN_TICKS : 0);
                if ((best.get(ns) ?? Infinity) <= nc) continue;
                best.set(ns, nc);
                prev.set(ns, st);
                (buckets[nc] ??= []).push(ns);
            }
        }
    }
    return null;
}

/** Other players on the sheep's field, one `see` a tick. Live HaggisAgain pushed two copies of sheep 4 against a player who
 * stood at 2594,3363 for 460 ticks, until the stall guard ended the row. */
export class PlayerWalls {
    /** Ticks on one tile that make a player a wall at any distance. A player who walks counts only beside the sheep. */
    static readonly STILL_TICKS = 5;
    private seen = new Map<number, Tile & { since: number }>();
    private tick = 0;
    see(tick: number, players: readonly { index: number; x: number; z: number }[], self: number | undefined): void {
        const next = new Map<number, Tile & { since: number }>();
        for (const p of players) {
            if (p.index === self) continue;
            const old = this.seen.get(p.index);
            next.set(p.index, old && same(old, p) ? old : { x: p.x, z: p.z, since: tick });
        }
        this.seen = next;
        this.tick = tick;
    }
    /** The tiles to push round, for a sheep at `t`. */
    tiles(t: Tile): Set<number> {
        return new Set([...this.seen.values()].filter(p => this.tick - p.since >= PlayerWalls.STILL_TICKS || Math.max(Math.abs(p.x - t.x), Math.abs(p.z - t.z)) <= 2).map(p => tileKey(p.x, p.z)));
    }
}

/** The first push direction of a path, or null for a path of one tile (the sheep is in the gate zone). */
export function firstDir(path: readonly Tile[]): Dir | null {
    return path.length >= 2 ? [path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z] : null;
}

/** A prod the bot sent: the tick it fires, its direction (null for gate-zone jump), and the sheep's tile at that tick. */
export interface Pending { fireAt: number; dir: Dir | null; from: Tile; bot: Tile }

/** `pending` as it fires in `tick`. A prod that stops a wander goes out before the side of the bot is known, so it has no
 * direction. It is a push all the same (diseased_sheep.rs2), and in the tick it fires the two tiles give the direction.
 * Without it the plan runs one push behind, and the sheep goes one tile past its next turn. */
export function firedProd(pending: Pending | null, tick: number, bot: Tile, sheep: Tile): Pending | null {
    // A moving target can change the approach and delay the prod. Predict only from the clicked tile.
    if (!pending || pending.dir || pending.fireAt !== tick || !same(sheep, pending.from) || inGateZone(sheep.x, sheep.z)) return pending;
    const dx = sheep.x - bot.x, dz = sheep.z - bot.z;
    return Math.abs(dx) + Math.abs(dz) === 1 ? { fireAt: tick, dir: [dx, dz], from: sheep, bot } : pending;
}

export interface HerdView {
    /** The tick of the observed state; the action goes out in tick + 1. */
    tick: number;
    bot: Tile;
    /** The last tick in which the bot's tile changed. */
    botMovedAt: number;
    sheep: Tile;
    pending: Pending | null;
    /** The sheep walked on its own in this tick and the one before: its wander mode walks it back toward its spawn
     * (Npc.ts wanderMode) until a prod sets its mode to none. */
    wandering?: boolean;
    /** Server `bot_delayed` varp (`Player.ts:1958-1970`): true when `processClientsIn` on tick + 1 will refuse input. */
    delayed?: boolean;
}

/** Whether the sheep's move into `now` (from `before`, the tile of the tick before) was the step of the prod that fired
 * in the tick before. A move that was not is the sheep's own wander. */
export function ownMove(tick: number, before: Tile | null, now: Tile, pending: Pending | null): boolean {
    if (!before || same(before, now)) return false;
    return !(pending && pending.dir && pending.fireAt === tick - 1 && same(before, pending.from) && now.x === pending.from.x + pending.dir[0] && now.z === pending.from.z + pending.dir[1]);
}

export type HerdAction =
    | { kind: 'wait'; why: string }
    | { kind: 'prod'; pending: Pending | null; why: string }
    | { kind: 'walk'; to: Tile; why: string };

/** The sheep's tile after the NPC phase of tick + 1: a prod that fired in `tick` moves it one step then. */
export function predictSheep(v: HerdView, can: CanStep): { at: Tile; predicted: boolean } {
    const p = v.pending;
    if (p && p.dir && p.fireAt === v.tick && same(v.sheep, p.from) && same(v.bot, p.bot) && can(p.from.x, p.from.z, p.dir[0], p.dir[1])) {
        return { at: { x: p.from.x + p.dir[0], z: p.from.z + p.dir[1] }, predicted: true };
    }
    return { at: v.sheep, predicted: false };
}

/** The action for tick + 1. `plan` gives the push path from a tile after a prod in direction `lastDir` (the script adds
 * NPC tiles and the fallback). */
export function herdStep(v: HerdView, can: CanStep, plan: (t: Tile, lastDir: Dir | null) => Tile[] | null): HerdAction {
    // The bot is delayed (`bot_delayed` varp) or in p_arrivedelay of a prod that fires in tick + 1: an op now is dropped.
    if (v.delayed) return { kind: 'wait', why: 'player delayed' };
    if (v.pending && v.pending.fireAt === v.tick + 1) return { kind: 'wait', why: 'prod fires next tick' };
    const { at: s } = predictSheep(v, can);
    const fireFromHere = v.botMovedAt >= v.tick ? v.tick + 2 : v.tick + 1;
    const manhattan = Math.abs(v.bot.x - s.x) + Math.abs(v.bot.z - s.z);
    const adjacent = manhattan === 1;
    if (inGateZone(s.x, s.z)) {
        // Any side jumps it: the server walks the bot to the nearest side.
        // Track fireAt so p_arrivedelay (adjacent after move, or 1-step walk into adjacent) does not drop a duplicate prod.
        const gateFireAt = adjacent ? fireFromHere : manhattan === 2 ? v.tick + 2 : null;
        const gatePending: Pending | null = gateFireAt !== null ? { fireAt: gateFireAt, dir: null, from: s, bot: v.bot } : null;
        return { kind: 'prod', pending: gatePending, why: 'gate zone' };
    }
    // A walking sheep moves each tick, so its push tile does too: a prod from any side stops the walk (the server walks
    // the bot to the sheep, 2 tiles a tick to its 1) and costs one push at most. Track fireAt when the bot reaches the
    // sheep in the same tick (adjacent or <=2 cheb / <=3 manhattan) so p_arrivedelay does not drop the next tick's op.
    if (v.wandering) {
        const cheb = Math.max(Math.abs(v.bot.x - s.x), Math.abs(v.bot.z - s.z));
        const wanderFireAt = adjacent ? fireFromHere : (cheb <= 2 || manhattan <= 3) ? v.tick + 2 : null;
        const wanderPending: Pending | null = wanderFireAt !== null ? { fireAt: wanderFireAt, dir: null, from: s, bot: v.bot } : null;
        return { kind: 'prod', pending: wanderPending, why: 'stop wander' };
    }
    const path = plan(s, v.pending?.dir ?? null);
    const d = path ? firstDir(path) : null;
    if (!d) return { kind: 'wait', why: 'no push path' };
    const push: Tile = { x: s.x - d[0], z: s.z - d[1] };
    if (same(v.bot, push) && adjacent) {
        return { kind: 'prod', pending: { fireAt: fireFromHere, dir: d, from: s, bot: push }, why: 'on push tile' };
    }
    // Two tiles behind in line: the server routes the op to the nearest side, the push tile, one step away.
    const behind2: Tile = { x: s.x - 2 * d[0], z: s.z - 2 * d[1] };
    if (same(v.bot, behind2) && can(behind2.x, behind2.z, d[0], d[1])) {
        return { kind: 'prod', pending: { fireAt: v.tick + 2, dir: d, from: s, bot: push }, why: 'one step behind' };
    }
    return { kind: 'walk', to: push, why: 'to push tile' };
}
