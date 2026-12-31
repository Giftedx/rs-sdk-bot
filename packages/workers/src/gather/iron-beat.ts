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
// The planner looks a few ores ahead over all tiles beside the rocks and gives the next roll with the lowest end tick.
export interface Spot { readonly x: number; readonly z: number }
/** `aim` is the tick of the next cast for a roll in the plan. */
export interface NextRoll { readonly stand: Spot; readonly rock: number; readonly roll: number; readonly hit: boolean; aim?: number }
/** `last` is the tick of the last cast. `lead` is the number of ticks from a cast to the roll before the hit counts. `now` is false when no cast can set the next roll. */
export interface CastClock { readonly last: number; readonly lead: 1 | 2; readonly now?: boolean }

export const CAST_TICKS = 5;
/** A monster can attack 8 ticks after the last cast (npc_combat.rs2). A guard cast after 6 ticks holds it off also when it comes one tick late. */
export const LOCK_TICKS = 7, GUARD_TICKS = 6;
/** Can a cast come `gap` ticks after the last one, with guard casts between them? */
export function castFits(gap: number): boolean {
    if (gap < CAST_TICKS) return false;
    return gap <= LOCK_TICKS || Array.from({ length: GUARD_TICKS - CAST_TICKS + 1 }, (_, i) => CAST_TICKS + i).some(g => castFits(gap - g));
}
/** Does a guard cast go out on `tick`? `aim` is the tick of the next cast for a roll. */
export function guardNow(tick: number, last: number, aim?: number): boolean {
    const gap = tick - last;
    if (gap < CAST_TICKS || aim === tick) return false;
    if (gap >= LOCK_TICKS) return true;
    if (aim === undefined || aim < tick) return gap >= GUARD_TICKS;
    if (aim - last <= LOCK_TICKS) return false;
    return castFits(aim - tick);
}
const KNIFE_TICKS = 3, HIT_TICKS = 2;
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
     * -Infinity when it shows it now. A click goes out on a tick that shows the ore and rolls one tick later. Without `cast` only the
     * knife sets the rolls.
     */
    next(last: number, at: Spot, back: readonly number[], depth = 4, cast?: CastClock): NextRoll | undefined {
        return this.search(last, at, [...back], depth, cast, cast?.now !== false)?.first;
    }

    private search(last: number, at: Spot, back: number[], depth: number, clock: CastClock | undefined, now: boolean): { end: number; first: NextRoll } | undefined {
        const steps = this.stepsFrom(at), hitCast = clock && last + HIT_TICKS - clock.lead;
        const can = now && !!clock && castFits(hitCast! - clock.last);
        let best: { end: number; first: NextRoll } | undefined;
        for (const stand of this.stands) {
            const far = steps.get(id(stand.at.x, stand.at.z));
            if (far === undefined) continue;
            const cast = far === 0 && can;
            for (const i of stand.rocks) {
                const ready = Math.max(last + (cast ? HIT_TICKS : KNIFE_TICKS), last + 1 + Math.ceil(far / 2), back[i]! + 1);
                if (best && ready > best.end) continue;
                const hit = cast && ready === last + HIT_TICKS;
                const first: NextRoll = { stand: stand.at, rock: i, roll: ready, hit, ...(hit ? { aim: hitCast } : {}) };
                let end = ready;
                if (depth > 1) {
                    const was = back[i]!;
                    back[i] = ready + this.respawn;
                    const then = this.search(ready, stand.at, back, depth - 1, hit ? { ...clock, last: hitCast! } : clock, true);
                    back[i] = was;
                    end = then?.end ?? ready;
                    if (!hit && then?.first.aim !== undefined) first.aim = then.first.aim;
                }
                if (!best || end < best.end || (end === best.end && ready < best.first.roll)) best = { end, first };
            }
        }
        return best;
    }
}
