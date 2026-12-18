// A wait spent logged out. The boards count logged-in ticks only (World.ts advancePlaytime runs in the player loop).
// A relog costs each open board the 6-tick relog penalty plus the login's logged-in ticks (relog-cost.ts). So a worker
// that must wait longer than that for a shop restock or a respawn ends its run, with `wait_offline=<ticks>` in its
// RESULT line, instead of waiting in game.
// The runner that started it (scripts/ironman-live-run/plan-row-live.ts) waits that long with no login, then runs
// the step again, at most OFFLINE_WAIT_MAX_RERUNS times, and stops when a rerun repeats the previous result.

import { relogTicksPerBoard } from './relog-cost';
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
 * The runner sets this variable on each run of a step: the reruns that it still allows after this run under
 * OFFLINE_WAIT_MAX_RERUNS. A worker that must finish its target in one run (a step that fails with the target short)
 * asks for a wait only while reruns are left, and plays on logged in after the last one. A worker run with the
 * variable unset (a bench case, a direct run) has no runner to rerun it.
 */
export const OFFLINE_RERUNS_LEFT_ENV = 'OFFLINE_WAIT_RERUNS_LEFT';

export const offlineRerunsLeftEnv = (reruns: number): Record<string, string> =>
    ({ [OFFLINE_RERUNS_LEFT_ENV]: String(Math.max(0, OFFLINE_WAIT_MAX_RERUNS - reruns)) });

/** The reruns left that the runner set for this run, or 0 with no runner. */
export function offlineRerunsLeft(env: Record<string, string | undefined> = process.env): number {
    const n = Number(env[OFFLINE_RERUNS_LEFT_ENV]);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * Whether the runner waits logged out and reruns the step: a wait was asked for and reruns are left. A rerun whose
 * result repeats the previous result word for word made no progress (as "bought 0 of 9 Law rune" twice), so the
 * runner stops there instead of logging in again.
 */
export const shouldWaitOffline = (result: string, reruns: number, previous?: string): number | null => {
    const contested = isContestedWait(result);
    const cap = contested ? OFFLINE_CONTESTED_MAX_RERUNS : OFFLINE_WAIT_MAX_RERUNS;
    return reruns < cap && (contested || previous === undefined || previous.trim() !== result.trim()) ? parseWaitOffline(result) : null;
};

/**
 * A wait for a resource that another player takes on its respawn (live IronKilt plan-40: both Heroes' Guild runite
 * rocks depleted on two logins 2402 ticks apart). The same result again is not a fault: the resource comes back by
 * itself, and a later login finds it once the other player leaves. Each rerun costs a login and a scan, about 6
 * logged-in ticks, so the cap allows OFFLINE_CONTESTED_MAX_RERUNS logged-out polls.
 */
export const CONTESTED_WORD = 'contested';
export const OFFLINE_CONTESTED_MAX_RERUNS = 36;
export const isContestedWait = (result: string): boolean => /(?:^|\s)contested(?=$|[\s)\],;.])/.test(result);

/** Ticks added to a seen respawn so the rerun logs in after the resource is back, not on its respawn tick. */
export const RESPAWN_MARGIN_TICKS = 2;

/**
 * Watches resources that respawn (rocks, trees, NPCs). A resource seen up and then seen depleted has a known depletion
 * tick, so its wait is the rest of its respawn delay. A resource first seen depleted could have gone at any tick of
 * its delay, so its wait is the full delay: that wait is logged out and costs no board tick, while a short guess costs
 * one more login and scan.
 */
export interface RespawnWatch {
    observe(key: string, up: boolean, tick: number): void;
    /** Ticks until the first watched resource is back; 0 when one is up; the full delay when none was seen. */
    remaining(respawnTicks: number, tick: number): number;
}

export function respawnWatch(): RespawnWatch {
    const state = new Map<string, { up: boolean; depletedAt?: number }>();
    return {
        observe(key, up, tick) {
            const prev = state.get(key);
            if (up) state.set(key, { up: true });
            else if (!prev) state.set(key, { up: false });
            else if (prev.up) state.set(key, { up: false, depletedAt: tick });
        },
        remaining(respawnTicks, tick) {
            const full = Math.max(0, Math.round(respawnTicks));
            let best = full + RESPAWN_MARGIN_TICKS;
            for (const v of state.values()) {
                if (v.up) return 0;
                const left = v.depletedAt === undefined ? full : Math.max(0, full - (tick - v.depletedAt));
                best = Math.min(best, left + RESPAWN_MARGIN_TICKS);
            }
            return best;
        },
    };
}

/**
 * Emit `wait_offline=<ticks>` only when incomplete and expected respawn wait exceeds rerun overhead. The rerun overhead
 * is never below the price of its relog (relog-cost.ts relogTicksPerBoard): a shorter wait is cheaper in game.
 */
export function offlineRespawnAsk(o: {
    waitTicks: number;
    rerunCostTicks?: number;
    targetMet?: boolean;
}): string | null {
    if (o.targetMet) return null;
    const wait = Math.round(o.waitTicks);
    if (!(wait > 0)) return null;
    const rerunCost = Math.max(relogTicksPerBoard(), Math.round(o.rerunCostTicks ?? OFFLINE_WAIT_RERUN_DEFAULT_TICKS));
    if (wait <= rerunCost) return null;
    return waitOfflineText(Math.min(wait, OFFLINE_WAIT_MAX_TICKS));
}
