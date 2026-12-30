// Lockstep practice engine only (SIM_LOCKSTEP=1): the world waits while an account of this process logs in, and while a
// plan row changes its step (from the end of one script to the first openBot of the next). Both take wall-clock time. An account that is online in that time gave a number
// of ticks that the machine decided, so one seed played a row with a partner in two ways. A held session sends no
// acknowledgement (inprocess/lockstep.ts), and the engine runs no tick.
// A login hold ends when the client has sent its login block: from there the engine holds the tick itself until its login
// thread answers (World.ts simAwaitAcks), and it needs the next tick to let the player in.
// Without SIM_LOCKSTEP=1 nothing here has an effect: no hold, and the WebSocket class stays the same.

/** The longest hold of one login or change of step. One that hangs or fails lets the world run on after it. */
export const LOGIN_HOLD_MS = 20_000;
/** The writes of a login on its socket (GameConnection.connect): the request for the login server, then the login block. */
const LOGIN_WRITES = 2;

const lockstep = (): boolean => process.env.SIM_LOCKSTEP === '1';
/** The start of each hold, by account. */
const logins = new Map<string, number>(), changes = new Map<string, number>();
let watched = false;

/** One login block left. With several logins at a time the oldest hold ends: only their number counts. */
function loginSent(): void {
    for (const name of logins.keys()) { logins.delete(name); return; }
}

type SocketArgs = string | string[] | Bun.WebSocketOptions | undefined;
type SocketClass = { new (url: string | URL, args?: SocketArgs): WebSocket };

/** The game client asks for the protocol `binary` (ClientStream.openSocket). The proxy wrapper of websocket-proxy.ts hands it on as an options object. */
export function isGameSocket(args: SocketArgs): boolean {
    const protocols = typeof args === 'object' && !Array.isArray(args) ? (args as { protocols?: string | string[] }).protocols : args;
    return Array.isArray(protocols) ? protocols.includes('binary') : protocols === 'binary';
}

/** `Native` with a count of the first writes of each game socket. It hands its arguments on unchanged. */
export function watchedSocket(Native: SocketClass): SocketClass {
    return class extends Native {
        #writes = 0;
        #game: boolean;
        constructor(url: string | URL, args?: SocketArgs) {
            super(url, args);
            this.#game = isGameSocket(args);
        }
        override send(data: Parameters<WebSocket['send']>[0]): void {
            super.send(data);
            if (this.#game && this.#writes < LOGIN_WRITES && ++this.#writes === LOGIN_WRITES) loginSent();
        }
    };
}

function watchLoginBlocks(): void {
    if (watched) return;
    watched = true;
    globalThis.WebSocket = watchedSocket(globalThis.WebSocket as unknown as SocketClass) as unknown as typeof WebSocket;
}

/** Starts the hold of a login, or keeps the one that runs. `online`: the account has a session to give back, so nothing logs in. */
export function holdForLogin(name: string, online: () => boolean = () => false): void {
    if (!lockstep() || logins.has(name.toLowerCase()) || online()) return;
    watchLoginBlocks();
    logins.set(name.toLowerCase(), performance.now());
}

/** Ends the hold of a login that is over, or that itself waits for game ticks. */
export function endLoginHold(name: string): void {
    logins.delete(name.toLowerCase());
}

/**
 * Holds the world between two steps of a row. No script waits for a tick there, but the tick listeners of the session's
 * monitors count as a waiting script (inprocess/lockstep.ts), so ticks went by as fast as the engine ran them. A wait of the row
 * itself (a logout, a dialog) still gets its ticks: see stepHoldLeft.
 */
export function holdForStepChange(account: string): void {
    const key = account.toLowerCase();
    if (lockstep() && !changes.has(key)) changes.set(key, performance.now());
}

export function endStepHold(account: string): void {
    changes.delete(account.toLowerCase());
}

function holdLeft(holds: Map<string, number>, now: number): number {
    let left = 0;
    for (const [name, since] of holds) {
        const rest = since + LOGIN_HOLD_MS - now;
        if (rest <= 0) holds.delete(name); else left = Math.max(left, rest);
    }
    return left;
}

/** The milliseconds that the logins in flight still hold the tick; 0 without one. */
export const loginHoldLeft = (now = performance.now()): number => holdLeft(logins, now);

/** The same for a change of step. It holds only while nothing waits for a tick (`waiting`). */
export const stepHoldLeft = (waiting: boolean, now = performance.now()): number => waiting ? 0 : holdLeft(changes, now);
