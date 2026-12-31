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
// The planner looks some ores ahead over all tiles beside the rocks and gives the next roll of the line with the lowest end tick.
export interface Spot { readonly x: number; readonly z: number }
/** `cast` is the tick of the next cast of the helper in the plan, for a roll or to hold the monsters off. */
export interface NextRoll { readonly stand: Spot; readonly rock: number; readonly roll: number; readonly hit: boolean; readonly cast?: number }
/** `last` is the tick of the last cast. `lead` is the number of ticks from a cast to the roll before the hit counts. `now` is false when no cast can set the next roll. */
export interface CastClock { readonly last: number; readonly lead: 1 | 2; readonly now?: boolean }

export const CAST_TICKS = 5;
/** A monster can attack 8 ticks after the last cast (npc_combat.rs2). A guard cast after 6 ticks holds it off also when it comes one tick late. */
export const LOCK_TICKS = 7, GUARD_TICKS = 6;
const KNIFE_TICKS = 3, HIT_TICKS = 2;
interface Line { readonly t: number; readonly at: Spot; readonly back: readonly number[]; readonly cast: number; readonly first?: NextRoll }
const id = (x: number, z: number) => `${x},${z}`;

export class IronBeatPlan {
    readonly stands: readonly { readonly at: Spot; readonly rocks: readonly number[] }[];
    private readonly steps = new Map<string, Map<string, number>>();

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
        const lead = clock?.lead ?? 1;
        let lines: Line[] = [{ t: last, at, back, cast: clock?.last ?? 0 }];
        for (let k = 0; k < depth; k++) {
            const found = new Map<string, Line>();
            const put = (from: Line, stand: Spot, rock: number, roll: number, hit: boolean, casts: number | undefined) => {
                const back = from.back.map((b, i) => (i === rock ? roll + this.respawn : b)), cast = casts ?? from.cast;
                const first = from.first ? (from.first.cast === undefined && casts !== undefined ? { ...from.first, cast: casts } : from.first)
                    : { stand, rock, roll, hit, ...(casts === undefined ? {} : { cast: casts }) };
                const key = `${stand.x},${stand.z}|${roll - cast}|${back.map(b => Math.max(0, b - roll)).join()}`, old = found.get(key);
                if (!old || roll < old.t) found.set(key, { t: roll, at: stand, back, cast, first });
            };
            for (const line of lines) {
                const steps = this.stepsFrom(line.at), t = line.t;
                for (const stand of this.stands) {
                    const far = steps.get(id(stand.at.x, stand.at.z));
                    if (far === undefined) continue;
                    for (const i of stand.rocks) {
                        const ready = Math.max(t + 1 + Math.ceil(far / 2), line.back[i]! + 1), set = t + HIT_TICKS - lead;
                        if (clock && far === 0 && ready <= t + HIT_TICKS && set - line.cast >= CAST_TICKS && (k > 0 || clock.now !== false))
                            put(line, stand.at, i, t + HIT_TICKS, true, set);
                        const roll = Math.max(t + KNIFE_TICKS, ready);
                        if (!clock) { put(line, stand.at, i, roll, false, undefined); continue; }
                        // A guard cast goes out after the knife. The next cast can come on the tick `end`.
                        const start = t + KNIFE_TICKS - lead, end = roll + HIT_TICKS - lead;
                        if (end - line.cast <= LOCK_TICKS) put(line, stand.at, i, roll, false, undefined);
                        for (let g = Math.max(start, line.cast + CAST_TICKS); g < end && g <= Math.max(start, line.cast + GUARD_TICKS); g++)
                            if (end - g <= LOCK_TICKS || g === end - 1) put(line, stand.at, i, roll, false, g);
                    }
                }
            }
            if (!found.size) break;
            const wait = (l: Line) => l.back.reduce((sum, b) => sum + Math.max(0, b - l.t), 0);
            lines = [...found.values()].map(l => [l, wait(l)] as const).sort((a, b) => a[0].t - b[0].t || a[1] - b[1]).slice(0, width).map(l => l[0]);
        }
        return lines[0]?.first;
    }
}
