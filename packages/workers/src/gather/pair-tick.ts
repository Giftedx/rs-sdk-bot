// One loop that plays two accounts reads both on the same server tick. The server sends the packets of a tick to one player after the other, so
// the loop of the first account can run before the packets of the second are read. The second then looks as it was one tick ago, and its
// click goes out a tick late.
import { endLoginHold, holdForLogin } from '../../../core/src/login-hold';
import type { Session } from '../../../core/src/inprocess';

/** The longest wait for the second account. A click has about 160 ms after the packets of its tick. */
const PAIR_MS = 30;
/** After this number of waits without a packet the two tick counts moved apart, so the distance is learned again. */
const LOST_TICKS = 4;
type Ticker = Pick<Session, 'tick' | 'onTick'>;

/** Gives a wait that ends when `other` has read the tick of `main`, at once when it already has. */
export function pairTick(main: Ticker, other: Ticker, ms = PAIR_MS): { both(): Promise<void>; stop(): void; waits: number; lost: number } {
    let ahead = Infinity, misses = 0, wake: (() => void) | undefined;
    const behind = () => main.tick() - other.tick(), hold = `pair:${Math.random()}`;
    const off = other.onTick(() => wake?.());
    const out = {
        waits: 0, lost: 0,
        async both(): Promise<void> {
            ahead = Math.min(ahead, behind());
            if (behind() <= ahead) { misses = 0; return; }
            out.waits++;
            // Practice only: the world waits for this program too.
            holdForLogin(hold);
            await new Promise<void>(ok => {
                const timer = setTimeout(ok, ms);
                wake = () => { if (behind() <= ahead) { clearTimeout(timer); ok(); } };
            });
            wake = undefined;
            endLoginHold(hold);
            if (behind() <= ahead) { misses = 0; return; }
            out.lost++;
            if (++misses >= LOST_TICKS) { ahead = behind(); misses = 0; }
        },
        stop: () => { if (typeof off === 'function') off(); },
    };
    return out;
}
