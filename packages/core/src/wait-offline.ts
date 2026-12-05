// A wait spent logged out. The boards count logged-in ticks only (World.ts advancePlaytime runs in the player loop),
// and a relog costs about 1 playtime tick (research/tick-tricks-web.md section 14). So a worker that must wait for a
// shop restock or a respawn ends its run, with `wait_offline=<ticks>` in its RESULT line, instead of waiting in game.
// The runner that started it (scripts/ironman-live-run/plan-row-live.ts) waits that long with no login, then runs
// the step again, at most OFFLINE_WAIT_MAX_RERUNS times.

/** World ticks are 600 ms. */
export const WORLD_TICK_MS = 600;
export const OFFLINE_WAIT_MAX_RERUNS = 5;
/** The longest wait a worker may ask for: 30 minutes. */
export const OFFLINE_WAIT_MAX_TICKS = 3_000;

export const waitOfflineText = (ticks: number): string => `wait_offline=${Math.round(ticks)}`;

/** The logged-out wait a RESULT line asks for, in ticks, or null for none. */
export function parseWaitOffline(result: string): number | null {
    const m = result.match(/(?:^|\s)wait_offline=(\d+)(?:\s|$)/);
    if (!m) return null;
    const ticks = Number(m[1]);
    return ticks > 0 ? Math.min(ticks, OFFLINE_WAIT_MAX_TICKS) : null;
}

/** Whether the runner waits logged out and reruns the step: a wait was asked for and reruns are left. */
export const shouldWaitOffline = (result: string, reruns: number): number | null =>
    reruns < OFFLINE_WAIT_MAX_RERUNS ? parseWaitOffline(result) : null;
