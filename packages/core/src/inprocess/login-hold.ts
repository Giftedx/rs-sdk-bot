// Lockstep practice engine only (SIM_LOCKSTEP=1): the world waits while an account of this process logs in.
// The start of a client takes wall-clock time. An account that plays while its partner logs in gave a number of ticks that the
// machine decided, so one seed played a row with a partner in two ways. A held session sends no acknowledgement (lockstep.ts), and
// the engine runs no tick. The hold ends when the client has sent its login block: from there the engine holds the tick itself
// until its login thread answers (World.ts simAwaitAcks), and it needs the next tick to let the player in.
// Without SIM_LOCKSTEP=1 nothing here has an effect: no hold, and the WebSocket class stays the same.

/** The longest hold of one login. A login that hangs or fails before the connection lets the world run on after it. */
export const LOGIN_HOLD_MS = 20_000;
/** The writes of a login on its socket (GameConnection.connect): the request for the login server, then the login block. */
const LOGIN_WRITES = 2;

const lockstep = (): boolean => process.env.SIM_LOCKSTEP === '1';
/** The logins that have not sent their login block, by account, with the start of the hold. */
const dialing = new Map<string, number>();
let watched = false;

/** One login block left. With several logins at a time the oldest hold ends: only their number counts. */
function loginSent(): void {
    for (const name of dialing.keys()) { dialing.delete(name); return; }
}

function watchLoginBlocks(): void {
    if (watched) return;
    watched = true;
    const Native = globalThis.WebSocket;
    globalThis.WebSocket = class extends Native {
        #writes = 0;
        #game: boolean;
        constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            this.#game = protocols === 'binary';
        }
        override send(data: Parameters<WebSocket['send']>[0]): void {
            super.send(data);
            if (this.#game && this.#writes < LOGIN_WRITES && ++this.#writes === LOGIN_WRITES) loginSent();
        }
    };
}

/** Starts the hold of a login, or keeps the one that runs. `online`: the account has a session to give back, so nothing logs in. */
export function holdForLogin(name: string, online: () => boolean = () => false): void {
    if (!lockstep() || dialing.has(name.toLowerCase()) || online()) return;
    watchLoginBlocks();
    dialing.set(name.toLowerCase(), performance.now());
}

/** Ends the hold of a login that is over, or that itself waits for game ticks. */
export function endLoginHold(name: string): void {
    dialing.delete(name.toLowerCase());
}

/** The milliseconds that the logins in flight still hold the tick; 0 without one. */
export function loginHoldLeft(now = performance.now()): number {
    let left = 0;
    for (const [name, since] of dialing) {
        const rest = since + LOGIN_HOLD_MS - now;
        if (rest <= 0) dialing.delete(name); else left = Math.max(left, rest);
    }
    return left;
}
