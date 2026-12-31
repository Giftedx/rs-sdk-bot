// Iron ore at a mean below the 3 ticks of the knife reset: a hit of a helper player sets the roll of the second rock beside one tile.
//
// Server rule (code-read):
// - A mining click rolls at once when %action_delay = map_clock (mining.rs2 mining_firstswing). Iron has no delay after the roll.
// - The knife cut sets %action_delay = map_clock + 2 (cut_logs.rs2), so a roll comes 3 ticks after the last roll, with up to 4 steps between.
// - A hit of a player queues pvp_retaliate, also after a miss. With auto-retaliate on, no open interaction and no path it sets
//   %action_delay = map_clock + 1 for a shortbow on accurate or rapid at hand (auto_retaliate.rs2). A roll then comes 2 ticks after the last
//   roll, from the same tile.
// - A splash is the hit to use: the spell of a helper in full metal armour (magic attack -65, bronze too) always fails, does no damage and
//   queues the retaliation at delay 0 (pvp_magic.rs2 pvp_spell_fail). A cast takes 5 ticks, so the hits are at least 5 ticks apart.
// - The server plays the players in a random order, new each 100 to 150 ticks (PlayerLoop.ts). A helper before the runner casts on the tick
//   after the roll (lead 1). A helper after the runner casts on the tick of the roll (lead 2), because its hit waits for the next tick.
// - A click that comes before the roll swings, and the server repeats it each tick until %action_delay = map_clock (mining_continue). After the
//   knife the click on the rock goes out one tick early, so it can reach the server a tick late.
// The planner looks some ores ahead over all tiles beside the rocks and gives the next roll of the line with the lowest end tick.
export interface Spot { readonly x: number; readonly z: number }
/** `cast` is the tick of the next cast of the helper in the plan, for a roll or to hold the monsters off. */
export interface NextRoll { readonly stand: Spot; readonly rock: number; readonly roll: number; readonly hit: boolean; readonly cast?: number }
/** `last` is the tick of the last cast. `lead` is the number of ticks from a cast to the roll before the hit counts. `now` is false when no cast can set the next roll. */
export interface CastClock { readonly last: number; readonly lead: 1 | 2; readonly now?: boolean }

export const CAST_TICKS = 5;
/** A monster can attack 8 ticks after the last cast (npc_combat.rs2). With 6 ticks between two casts at most, one late cast still holds it off. */
export const LOCK_TICKS = 6, GUARD_TICKS = 6;
const KNIFE_TICKS = 3, HIT_TICKS = 2;
/** The numbers of a line before the rocks. */
const ROW = 5;
/** No tick at all. The search holds plain integers. */
const NEVER = -1_000_000_000;
/** Lines that one step of the search can find: `width` lines with each rock beside each tile, times the guard casts. */
const FOUND_MAX = 16_384, SLOTS = 32_768;
const id = (x: number, z: number) => `${x},${z}`;

export class IronBeatPlan {
    readonly stands: readonly { readonly at: Spot; readonly rocks: readonly number[] }[];
    private readonly steps = new Map<string, Map<string, number>>();
    /** Ticks of a run between two stands, 99 for no way. */
    private readonly runs: Int32Array;
    // The lines of one step of the search: tick, stand, last cast, first choice, cast of the first choice, and the return tick of each rock.
    private readonly pool: readonly [Int32Array, Int32Array];
    private readonly slots = new Int32Array(SLOTS);
    private readonly near = new Float64Array(FOUND_MAX);
    private readonly far = new Float64Array(FOUND_MAX);
    private readonly order = new Float64Array(FOUND_MAX);

    constructor(readonly rocks: readonly Spot[], readonly respawn: number, private readonly blocked: ReadonlySet<string> = new Set()) {
        const stands = new Map<string, { at: Spot; rocks: number[] }>();
        rocks.forEach((r, i) => {
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const at = { x: r.x + dx, z: r.z + dz }, k = id(at.x, at.z);
                if (this.shut(at.x, at.z)) continue;
                (stands.get(k) ?? stands.set(k, { at, rocks: [] }).get(k)!).rocks.push(i);
            }
        });
        this.stands = [...stands.values()];
        this.runs = Int32Array.from(this.stands.flatMap(a => this.runsFrom(a.at)));
        const size = FOUND_MAX * (ROW + rocks.length);
        this.pool = [new Int32Array(size), new Int32Array(size)];
    }

    private runsFrom(at: Spot): number[] {
        const steps = this.stepsFrom(at);
        return this.stands.map(s => Math.ceil((steps.get(id(s.at.x, s.at.z)) ?? 198) / 2));
    }

    private shut(x: number, z: number): boolean {
        return this.blocked.has(id(x, z)) || this.rocks.some(r => r.x === x && r.z === z);
    }

    /** Steps between two tiles around the rocks. A diagonal step needs both side tiles free. */
    stepsFrom(from: Spot): Map<string, number> {
        const key = id(from.x, from.z), old = this.steps.get(key);
        if (old) return old;
        const dist = new Map<string, number>([[key, 0]]), queue: Spot[] = [from];
        for (let q = queue.shift(); q; q = queue.shift()) {
            const d = dist.get(id(q.x, q.z))!;
            if (d >= 16) continue;
            for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                const x = q.x + dx, z = q.z + dz;
                if ((!dx && !dz) || dist.has(id(x, z)) || this.shut(x, z)) continue;
                if (dx && dz && (this.shut(q.x + dx, q.z) || this.shut(q.x, q.z + dz))) continue;
                dist.set(id(x, z), d + 1);
                queue.push({ x, z });
            }
        }
        this.steps.set(key, dist);
        return dist;
    }

    /**
     * The next roll after a roll (or an idle tick) at `last`. `back[i]` is the first tick on which rock i shows its ore again, or
     * -Infinity when it shows it now. A click goes out on a tick that shows the ore and rolls one tick later. Without `clock` only the
     * knife sets the rolls. The search keeps the `width` best lines over `depth` rolls.
     */
    next(last: number, at: Spot, back: readonly number[], clock?: CastClock, depth = 14, width = 100): NextRoll | undefined {
        // This runs between the tick of the server and the click, and the click must leave within about 160 ms. So: integers, no objects.
        const { rocks, stands, runs, slots, near, far, order, respawn } = this, R = rocks.length, W = ROW + R, S = stands.length;
        const lead = clock?.lead ?? 1, start = this.runsFrom(at), here = stands.findIndex(s => s.at.x === at.x && s.at.z === at.z);
        const base = respawn + 2, firsts: { stand: number; rock: number; roll: number; hit: boolean }[] = [];
        const [from, to] = this.pool;
        let lines = 1;
        from[0] = last;
        from[1] = here;
        from[2] = clock?.last ?? 0;
        from[3] = -1;
        from[4] = NEVER;
        for (let i = 0; i < R; i++) from[ROW + i] = Math.max(NEVER, back[i]!);
        for (let k = 0; k < depth; k++) {
            let found = 0;
            slots.fill(0);
            const put = (f: number, stand: number, rock: number, roll: number, hit: boolean, casts: number) => {
                const cast = casts === NEVER ? from[f + 2]! : casts;
                let high = 0, low = 0;
                // Two numbers hold the state: each rock takes one digit.
                for (let i = 0; i < R; i++) {
                    const wait = Math.max(0, (i === rock ? roll + respawn : from[f + ROW + i]!) - roll);
                    if (i < 6) low = low * base + wait; else high = high * base + wait;
                }
                high = (high * S + stand) * 65_536 + roll - cast;
                let slot = (Math.imul(low | 0, 0x9e3779b1) ^ Math.imul(high | 0, 0x85ebca6b)) >>> 17;
                let row = -1;
                for (; slots[slot]; slot = (slot + 1) & (SLOTS - 1)) if (near[slots[slot]! - 1] === low && far[slots[slot]! - 1] === high) { row = slots[slot]! - 1; break; }
                if (row >= 0 && roll >= to[row * W]!) return;
                if (row < 0) {
                    if (found >= FOUND_MAX) return;
                    row = found++;
                    slots[slot] = row + 1;
                    near[row] = low;
                    far[row] = high;
                }
                const r = row * W;
                to[r] = roll;
                to[r + 1] = stand;
                to[r + 2] = cast;
                if (from[f + 3]! < 0) {
                    to[r + 3] = firsts.push({ stand, rock, roll, hit }) - 1;
                    to[r + 4] = casts;
                } else {
                    to[r + 3] = from[f + 3]!;
                    to[r + 4] = from[f + 4] === NEVER ? casts : from[f + 4]!;
                }
                for (let i = 0; i < R; i++) to[r + ROW + i] = i === rock ? roll + respawn : from[f + ROW + i]!;
            };
            for (let l = 0; l < lines; l++) {
                const f = l * W, t = from[f]!, on = from[f + 1]!, thrown = from[f + 2]!;
                for (let stand = 0; stand < S; stand++) {
                    const run = k === 0 ? start[stand]! : runs[on * S + stand]!;
                    if (run >= 99) continue;
                    for (const i of stands[stand]!.rocks) {
                        const ready = Math.max(t + 1 + run, from[f + ROW + i]! + 1), set = t + HIT_TICKS - lead;
                        if (clock && stand === on && ready <= t + HIT_TICKS && set - thrown >= CAST_TICKS && (k > 0 || clock.now !== false))
                            put(f, stand, i, t + HIT_TICKS, true, set);
                        const roll = Math.max(t + KNIFE_TICKS, ready);
                        if (!clock) { put(f, stand, i, roll, false, NEVER); continue; }
                        // A guard cast goes out after the knife. The next cast can come on the tick `end`.
                        const start = t + KNIFE_TICKS - lead, end = roll + HIT_TICKS - lead;
                        if (end - thrown <= LOCK_TICKS) put(f, stand, i, roll, false, NEVER);
                        for (let g = Math.max(start, thrown + CAST_TICKS); g < end && g <= Math.max(start, thrown + GUARD_TICKS); g++)
                            if (end - g <= LOCK_TICKS || g === end - 1) put(f, stand, i, roll, false, g);
                    }
                }
            }
            if (!found) break;
            for (let l = 0; l < found; l++) {
                const r = l * W, t = to[r]!;
                let wait = 0;
                for (let i = 0; i < R; i++) wait += Math.max(0, to[r + ROW + i]! - t);
                order[l] = ((t - last) * 4096 + wait) * FOUND_MAX + l;
            }
            order.subarray(0, found).sort();
            // The best lines go back into the first pool, in their order.
            lines = Math.min(width, found);
            for (let l = 0; l < lines; l++) {
                const r = (order[l]! % FOUND_MAX) * W;
                for (let i = 0; i < W; i++) from[l * W + i] = to[r + i]!;
            }
        }
        const first = firsts[from[3]!];
        if (!first) return undefined;
        const { stand, rock, roll, hit } = first;
        return { stand: stands[stand]!.at, rock, roll, hit, ...(from[4] === NEVER ? {} : { cast: from[4]! }) };
    }
}
