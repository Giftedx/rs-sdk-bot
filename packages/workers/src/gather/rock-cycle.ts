// The opening clock of a small rock site that other players also mine (Shilo Village gem rocks).
//
// A rock comes back a fixed time after it was mined, so a rock seen going down has a known opening. Live record of
// NotHaggis (quest-legends, 621 ticks): each of the 7 rocks came back 135 or 136 ticks after it went down, and a rival
// took each one about 4 ticks after it opened. A swing that starts when the rock is seen up rolls 3 ticks later, on the
// rival's own roll. Waiting beside the next rock with the knife cut already counting puts the roll on the first tick.
export interface RockTile { readonly x: number; readonly z: number }
export interface RockDue extends RockTile { readonly due: number }

const key = (r: RockTile): string => `${r.x},${r.z}`;

/** Ticks after its due tick that a rock still counts as the next one: the clock can be a tick or two out. */
export const ROCK_LATE_TICKS = 4;

export interface RockCycle {
    /** The rocks that are up on this tick. */
    observe(up: readonly RockTile[], tick: number): void;
    /** The next rock to open, once one rock was seen to go down and come back. */
    next(tick: number): RockDue | undefined;
}

export function rockCycle(): RockCycle {
    let last = new Map<string, RockTile>();
    const down = new Map<string, RockTile & { at: number }>();
    let period: number | undefined;
    return {
        observe(up, tick) {
            const now = new Map(up.map(r => [key(r), { x: r.x, z: r.z }] as const));
            for (const k of now.keys()) {
                const gone = down.get(k);
                if (gone) { period = tick - gone.at; down.delete(k); }
            }
            for (const [k, r] of last) if (!now.has(k)) down.set(k, { ...r, at: tick });
            last = now;
        },
        next(tick) {
            if (period === undefined) return undefined;
            let best: RockDue | undefined;
            for (const r of down.values()) {
                const due = r.at + period;
                if (due + ROCK_LATE_TICKS < tick) continue;
                if (!best || due < best.due) best = { x: r.x, z: r.z, due };
            }
            return best;
        },
    };
}

/** Knife-cut ticks between two cuts: the cut lets one roll land 2 ticks later (knife-reset.ts). */
export const SWING_TICKS = 3;
/** The roll of a cut lands this many ticks later. */
const CUT_LEAD_TICKS = 2;

/**
 * Whether to send the knife cut now, while no rock is up. The roll lands 2 ticks after the cut, so with a known opening
 * the cut goes out 2 ticks before it, or one swing earlier. A cut that is already late goes out at once. Without a known
 * opening the cuts follow each other.
 */
export function idleCutDue(now: number, lastCut: number, due?: number): boolean {
    if (now - lastCut < SWING_TICKS) return false;
    if (due === undefined) return true;
    const left = due - now;
    return left <= CUT_LEAD_TICKS || left === CUT_LEAD_TICKS + SWING_TICKS;
}
