// A planned wait: a script declares that it waits on purpose for a server event (status.ts declarePlannedWait), with
// its own bound. The status file carries it as `plannedWait`, and the live stall guard
// (scripts/ironman-live-run/live-watch.ts) does not report idle ticks inside it. Outside a declared wait the guard
// stays strict. The guard ignores a wait longer than PLANNED_WAIT_MAX_TICKS or one that ended.

export interface PlannedWait {
    readonly reason: string;
    /** Session ticks (the status file `tick`). */
    readonly from: number;
    readonly until: number;
}

export const PLANNED_WAIT_MAX_TICKS = 3000;

/** The declared wait that covers `tick`, or null when there is none or it is not valid. */
export function activePlannedWait(raw: unknown, tick: number): PlannedWait | null {
    if (!raw || typeof raw !== 'object') return null;
    const w = raw as Record<string, unknown>;
    const { reason, from, until } = w;
    if (typeof reason !== 'string' || !reason.trim()) return null;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until)) return null;
    const f = from as number, u = until as number;
    if (u < f || u - f > PLANNED_WAIT_MAX_TICKS) return null;
    return tick >= f && tick <= u ? { reason, from: f, until: u } : null;
}
