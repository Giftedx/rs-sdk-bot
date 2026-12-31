// The time from the packets of a tick to the last click of a loop. A live click must leave within about 160 ms, else it counts one tick later
// (LIVE_LATE_CURVE of packages/practice/src/late-clicks.ts).
import type { Session } from '../../../core/src/inprocess';

export interface SendClock { sent(): void; text(): string; stop(): void }

/** Start it before the loop. `sent` marks the end of the sends of one tick, and `text` gives p50, p99 and the longest time in ms. */
export function sendClock(s: Pick<Session, 'onTick'>, now: () => number = () => performance.now()): SendClock {
    const took: number[] = [];
    let at: number | undefined;
    const off = s.onTick(() => { at = now(); });
    return {
        sent: () => { if (at !== undefined) took.push(now() - at); at = undefined; },
        text: () => {
            const all = [...took].sort((a, b) => a - b), part = (share: number) => (all[Math.floor(share * (all.length - 1))] ?? 0).toFixed(1);
            return `p50=${part(0.5)} p99=${part(0.99)} max=${part(1)}`;
        },
        stop: () => { if (typeof off === 'function') off(); },
    };
}
