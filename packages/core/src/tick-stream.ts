import { isLocalServer } from './localserver';
// LiveDriver.nextTick from UberMouse's conductor distinguishes a frozen client
// from a tick-budget expiry. Keep the same monotonic, new-tick condition here.
// A practice engine in lockstep holds its ticks for a route plan (10 s, workers/src/market/walk.ts), so practice waits longer.
export const DEFAULT_TICK_IDLE_MS = 15_000;
// Live: in 806,093 recorded ticks no tick came more than 5.2 s late, and none came back after a longer silence. The
// longest known interval between two ticks of the public server is 8.2 s (vendor docs/server-performance-2026-10-11.json).
// The rest is reserve: one longer server pause would end the step of every bot at once.
export const LIVE_TICK_IDLE_MS = 12_000;
export const tickIdleFor = (server: string): number | undefined => isLocalServer(server) ? undefined : LIVE_TICK_IDLE_MS;
const QUIET_STEP_MS = 1_000;
/**
 * The time without a tick in which this process could read one. A blocked event loop or a PC asleep reads no socket, so a
 * step that ran late counts as `stepMs` only. Live workers had blocks of up to 16.3 s, and the late ticks came right after.
 */
export function quietClock(stepMs: number, now: () => number = () => performance.now()): { reset(): void; passed(): number } {
    let quiet = 0, at = now();
    return {
        reset() { quiet = 0; at = now(); },
        passed() { const t = now(); quiet += Math.max(0, Math.min(t - at, stepMs)); at = t; return quiet; },
    };
}
// How many tick streams are open in this process: every waitTicks, waitUntil, checked action and walk leg holds one
// while it waits. The lockstep acknowledgement (inprocess.ts) reads it: a script with no open stream is working off
// the tick clock.
export const tickWaits = { active: 0 };
export class TickStallError extends Error {
    constructor(ms: number) { super(`tick stream stalled: no new game tick for ${ms}ms`); this.name = 'TickStallError'; }
}

export function watchTickStream(source: { onTick(cb: () => void): () => void; tick?(): number | undefined; tickIdleMs?: number }, next: () => void,
    failed: (error: TickStallError) => void, idleMs = source.tickIdleMs ?? DEFAULT_TICK_IDLE_MS): () => void {
    if (!Number.isFinite(idleMs) || idleMs <= 0 || idleMs > 2_147_483_647) throw Error('invalid tick stream idle deadline');
    let stopped = false, lastTick = source.tick?.() ?? -1;
    const quiet = quietClock(QUIET_STEP_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    tickWaits.active++;
    const close = () => { if (stopped) return; stopped = true; tickWaits.active--; unsubscribe(); clearTimeout(timer); };
    const check = () => {
        if (stopped) return;
        const remaining = idleMs - quiet.passed();
        if (remaining <= 0) { close(); failed(new TickStallError(idleMs)); }
        else timer = setTimeout(check, Math.ceil(Math.min(remaining, QUIET_STEP_MS)));
    };
    unsubscribe = source.onTick(() => {
        if (stopped) return;
        const current = source.tick?.();
        if (current === undefined || current > lastTick) { lastTick = current ?? lastTick + 1; quiet.reset(); }
        next();
    });
    if (stopped) unsubscribe(); else timer = setTimeout(check, Math.min(idleMs, QUIET_STEP_MS));
    return close;
}
