// A wait spent logged out. The boards count logged-in ticks only (World.ts advancePlaytime runs in the player loop),
// and a relog costs about 1 playtime tick (research/tick-tricks-web.md section 14). So a worker that must wait for a
// shop restock or a respawn ends its run, with `wait_offline=<ticks>` in its RESULT line, instead of waiting in game.
// The runner that started it (scripts/ironman-live-run/plan-row-live.ts) waits that long with no login, then runs
// the step again, at most OFFLINE_WAIT_MAX_RERUNS times, and stops when a rerun repeats the previous result.

import { LIVE_TICK_MS } from './websocket-proxy';

export const OFFLINE_WAIT_MAX_RERUNS = 5;
/** The longest wait a worker may ask for: 20 minutes at the live tick. */
export const OFFLINE_WAIT_MAX_TICKS = 3_000;

export const waitOfflineText = (ticks: number): string => `wait_offline=${Math.round(ticks)}`;

/** The wall time of a logged-out wait of `ticks` live ticks. */
export const offlineWaitMs = (ticks: number): number => ticks * LIVE_TICK_MS;

/** The logged-out wait a RESULT line asks for, in ticks, or null for none. */
export function parseWaitOffline(result: string): number | null {
    // Workers also write the token in brackets, as in "shelf drained (wait_offline=300)".
    const m = result.match(/(?:^|[\s(\[])wait_offline=(\d+)(?=$|[\s)\],;.])/);
    if (!m) return null;
    const ticks = Number(m[1]);
    return ticks > 0 ? Math.min(ticks, OFFLINE_WAIT_MAX_TICKS) : null;
}

export const OFFLINE_WAIT_RERUN_DEFAULT_TICKS = 10;

/**
 * Whether the runner waits logged out and reruns the step: a wait was asked for and reruns are left. A rerun whose
 * result repeats the previous result word for word made no progress (as "bought 0 of 9 Law rune" twice), so the
 * runner stops there instead of logging in again.
 */
export const shouldWaitOffline = (result: string, reruns: number, previous?: string): number | null =>
    reruns < OFFLINE_WAIT_MAX_RERUNS && (previous === undefined || previous.trim() !== result.trim())
        ? parseWaitOffline(result)
        : null;

/** Emit `wait_offline=<ticks>` only when incomplete and expected respawn wait exceeds rerun overhead. */
export function offlineRespawnAsk(o: {
    waitTicks: number;
    rerunCostTicks?: number;
    targetMet?: boolean;
}): string | null {
    if (o.targetMet) return null;
    const wait = Math.round(o.waitTicks);
    if (!(wait > 0)) return null;
    const rerunCost = Math.max(1, Math.round(o.rerunCostTicks ?? OFFLINE_WAIT_RERUN_DEFAULT_TICKS));
    if (wait <= rerunCost) return null;
    return waitOfflineText(Math.min(wait, OFFLINE_WAIT_MAX_TICKS));
}
