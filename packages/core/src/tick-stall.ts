import { quietClock } from './tick-stream';
// A session whose game ticks have stopped arriving, without a disconnect, holds its account and its process until
// something ends it: a quest script that waits on the next tick waits for ever, and only the status row's clock shows
// it. The watch ends such a session after TICK_STALL_MS without a tick, on the clock, so the account is freed.
export const TICK_STALL_MS = Math.max(1_000, Number(process.env.TICK_STALL_MS ?? 45_000));
// Live: a wait of the script fails after LIVE_TICK_IDLE_MS (tick-stream.ts) and its step then needs about 5 s to log out.
// This watch is for a script that waits on something else. No live line came back after 5.2 s of silence.
export const LIVE_TICK_STALL_MS = Math.max(1_000, Number(process.env.TICK_STALL_MS ?? 24_000));
export function startTickStallWatch(s: { onTick(cb: () => void): () => void }, onStall: (detail: string) => void,
    opts: { ms?: number; every?: number; now?: () => number; setInterval?: typeof globalThis.setInterval; clearInterval?: typeof globalThis.clearInterval } = {}): { stop(): void } {
    const ms = opts.ms ?? TICK_STALL_MS, now = opts.now ?? Date.now, every = opts.every ?? Math.min(10_000, Math.max(100, Math.floor(ms / 4)));
    const quiet = quietClock(every, now);
    let fired = false, stopped = false;
    const off = s.onTick(() => { quiet.reset(); });
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        if (timer !== undefined) (opts.clearInterval ?? clearInterval)(timer);
        off();
    };
    timer = (opts.setInterval ?? setInterval)(() => {
        const idle = quiet.passed();
        if (!fired && idle >= ms) {
            fired = true;
            stop();
            onStall(`tick stream stalled: ${Math.round(idle / 1000)} s without a game tick`);
        }
    }, every);
    return { stop };
}
