// A relog inside one worker run: log the account out and in again, and go on with the new session.
// The pickpocket stun is a temporary varp that a relog clears (research/thieving-ladder.md "Other ways to skip the
// stun"). A relog costs each open board the 6-tick relog penalty plus the login's logged-in ticks (relog-cost.ts).
//
// Three hooks on the session object own the relog (symbol keys, so a session proxy forwards or overrides them):
// - RELOG_REOPEN: how to log in again. openBot (open.ts) sets it to the same openBot call; a bot host that lends
//   sessions (scripts/ironman-live-run/plan-row-live.ts) sets it to its own openBot, so the new session is tracked.
// - RELOG_LOGOUT: how to log this session out. Without it, relogLogout below runs on the session itself. A borrowed
//   session (plan-row-live.ts borrowSession) defers its logout click, so its host sets this hook to log out the
//   real session.
// - RELOG_GATE: the live release gate of the next login (open.ts), for a caller that asks before it logs out.
// The planned logout does not reach the script's onSessionEnd or onStop (the session is marked as settling), and
// the session's LEDGER line is printed first, so the stage ledger still counts every logged-in tick.
import type { Session } from '../inprocess';
import { currentHostedScope } from './host-scope';
import { isLocalServer } from '../localserver';
import { gameDialAddress } from '../websocket-proxy';
import { closeWithin, ledgers, logoutSession, sessionLogs, settling, stopSessionMonitors } from './monitors';
import { borrowedFrom, isRelogEnded, latestSession, loginWaitOf, markRelogEnded, setLoginWait, setRelogPending, setSuccessor } from '../relog-chain';

export { BORROWED_FROM, borrowedFrom, chainTick, isRelogEnded, isRelogPending, latestSession } from '../relog-chain';

export const RELOG_REOPEN = Symbol.for('rsbot.relogReopen');
export const RELOG_LOGOUT = Symbol.for('rsbot.relogLogout');
export const RELOG_GATE = Symbol.for('rsbot.relogGate');

type Reopen = () => Promise<Session>;
type Logout = () => Promise<void>;
const hooksOf = (s: Session) => s as unknown as { [RELOG_REOPEN]?: Reopen; [RELOG_LOGOUT]?: Logout; [RELOG_GATE]?: () => Promise<void> };

/** Sets one relog hook on a session object. A frozen or sealed test double keeps no hook. */
export function setRelogHook(s: Session, key: typeof RELOG_REOPEN, fn: Reopen): void;
export function setRelogHook(s: Session, key: typeof RELOG_LOGOUT, fn: Logout): void;
export function setRelogHook(s: Session, key: typeof RELOG_GATE, fn: () => Promise<void>): void;
export function setRelogHook(s: Session, key: typeof RELOG_REOPEN | typeof RELOG_LOGOUT | typeof RELOG_GATE, fn: Reopen | Logout): void {
    try {
        (hooksOf(s) as Record<symbol, unknown>)[key] = fn;
    } catch { /* non-extensible double */ }
}

/** True when this session can log in again in place (it has a reopen hook). */
export const canRelog = (s: Session): boolean => typeof hooksOf(s)[RELOG_REOPEN] === 'function';

const logOf = (s: Session) => sessionLogs.get(s)
    ?? ((l: string) => { const hosted = currentHostedScope(); if (hosted) hosted.log(l); else console.log(l); });

/**
 * Logs one real session out for a relog: prints its LEDGER line, then logs out with no end callback, then closes
 * the socket and stops the session's monitors. Throws when the server did not end the session.
 */
export async function relogLogout(
    s: Session,
    o: { log?: (line: string) => void; logout?: (s: Session) => Promise<string> } = {},
): Promise<void> {
    const write = o.log ?? logOf(s);
    settling.add(s);
    const out = await (o.logout ?? logoutSession)(s);
    if (out !== 'logged-out' && out !== 'disconnected') {
        // Still logged in: the session goes on, and its own end callbacks apply again.
        settling.delete(s);
        throw new Error(`relog logout: ${out}`);
    }
    const led = ledgers.get(s);
    if (led) {
        ledgers.delete(s);
        const { formatLedger } = await import('../ledger');
        write(`${formatLedger(led.stop())} at=${Date.now()} bot=${s.name}`);
    }
    markRelogEnded(s);
    await closeWithin([s], 5_000);
    stopSessionMonitors(s);
}

/**
 * Whether the next login of this session's account passes the live release gate now. A script that cannot resume after a
 * failed login (a quest leg) asks this before it logs out. A refusal that relogSession waits out (RELOG_GATE_WAIT) counts
 * as open. A session with no reopen hook cannot relog.
 */
export async function relogAllowed(s: Session): Promise<boolean> {
    if (!canRelog(s)) return false;
    try {
        await hooksOf(s)[RELOG_GATE]?.();
        return true;
    } catch (error) {
        return RELOG_GATE_WAIT.test(String(error));
    }
}

/** A login refusal that a short wait clears: the server still holds the old player or GitHub locked the claim ref briefly. */
export const RELOG_CLAIM_RETRY = /fleet swarm claim authority (?:unavailable|timed out)|etimedout|gitcredentialmanager/i;
export const RELOG_RETRY = /already logged in|try again|econnreset|timeout|etimedout|fleet swarm claim authority (?:unavailable|timed out)|gitcredentialmanager/i;
export const RELOG_ATTEMPTS = 5;
/**
 * A refusal of the live release gate (worker-release/peers.ts) that another process ends: a peer session on another
 * release logs out, a stale peer row settles, or a release build finishes. The account is logged out, so a wait costs
 * no tick, while a failed relog ends the attempt and the next one pays the bank trip and the walk again. Each try asks
 * the whole gate again. A changed release source, a stop file and a held claim never match: only a new process, the
 * owner or a recovery clears those.
 */
export const RELOG_GATE_WAIT = /no worker progress: (?:active legacy\/different release|release peer state unknown|release build in progress)/i;
export const RELOG_GATE_PAUSE_MS = 5_000;
export const RELOG_GATE_WAIT_MS = 180_000;

/**
 * The window of the logins after a lost connection. The server keeps the player in the world for 500 ticks at least, and
 * each of them is on the board clock. A login in that time takes the player over, which is no relog. So the login is
 * tried every 6 s in the first minute and every 15 s to the end of the window. Then the caller fails as after any login.
 */
export const DROP_WINDOW_MS = 200_000;
/** The pause before the next try, or null when it would end after the window. */
export function dropPauseMs(droppedAt: number, now: number, least = 0): number | null {
    const pause = Math.max(now - droppedAt < 60_000 ? 6_000 : 15_000, least);
    return now + pause - droppedAt > DROP_WINDOW_MS ? null : pause;
}
/**
 * The pause of a runner whose release check gives no answer for a peer (worker-release/peers.ts): 10 s, 5 times, and after a
 * lost connection for as long as the login itself is tried. Null: the check fails.
 */
export const releaseCheckPauseMs = (attempt: number, droppedAt: number | null, now: number): number | null =>
    (droppedAt === null ? null : dropPauseMs(droppedAt, now)) ?? (attempt < 6 ? 10_000 : null);
/** A failure before the login: the claim authority or the release gate gave no answer. Each other refusal is final. */
export const DROP_RETRY = /fleet swarm claim authority (?:unavailable|timed out)|etimedout|gitcredentialmanager|no worker progress: release peer state unknown/i;
// A claim that never reached GitHub cost no call there. Each other failed claim can cost 13 calls (3 reads or pushes with
// 2 network retries each), so 3 of them keep one drop below 40 calls. These are the pauses between them.
const NO_GITHUB = /could not resolve host|failed to connect|connection refused/i;
const DROP_CLAIM_PAUSES_MS = [6_000, 30_000];

/** True when the game server answers one of the HTTP requests that a login makes before it opens its socket. */
export const gameHostAnswers = (server: string, ask = async (url: string): Promise<boolean> => (await fetch(url, { signal: AbortSignal.timeout(5_000) })).ok): Promise<boolean> =>
    ask(`${isLocalServer(server) ? `http://${server}` : gameDialAddress(`https://${server}`)}/crc`).catch(() => false);

/**
 * Logs in after a lost connection, in the window above. Each try is the whole login with its own release gate and claim.
 * The game host must answer before a try: a login whose socket fails keeps its claim, and that claim then refuses each
 * login of the next 200 s. The stop is asked straight before each try, the first one included, and again between the claim
 * and the socket, because a claim can take two minutes. `droppedAt` is read again
 * after each pause, so a login that got further ends the tries. The window limits the start of the last try.
 */
export async function loginAfterDrop<T>(io: {
    name: string;
    droppedAt: () => number | null;
    answers: () => Promise<boolean>;
    open: () => Promise<T>;
    /** Why no login may follow (a stop file, a hold, an abort), or null. */
    stopped: () => string | null;
    log: (line: string) => void;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
}): Promise<T> {
    const now = io.now ?? Date.now, sleep = io.sleep ?? ((ms: number) => Bun.sleep(ms));
    const droppedAt = io.droppedAt(), wait = loginWaitOf(io.name);
    const goOn = () => { const stop = io.stopped(); if (stop) throw new Error(`login after a lost connection ended: ${stop}`); };
    let claims = 0;
    for (let attempt = 1; ; attempt++) {
        let failure: unknown, least = 0;
        const answered = await io.answers();
        goOn();
        if (answered) {
            setLoginWait(io.name, async () => { await wait?.(); goOn(); });
            try {
                return await io.open();
            } catch (error) {
                const text = String(error);
                if (!DROP_RETRY.test(text)) throw error;
                failure = error;
                if (!/release peer state unknown/i.test(text) && !NO_GITHUB.test(text)) {
                    if (claims >= DROP_CLAIM_PAUSES_MS.length) throw error;
                    least = DROP_CLAIM_PAUSES_MS[claims++]!;
                }
            } finally {
                setLoginWait(io.name, wait ?? null);
            }
        } else failure = new Error('login: ECONNREFUSED the game host gives no answer after a lost connection');
        const pause = droppedAt === null ? null : dropPauseMs(droppedAt, now(), least);
        if (pause === null) throw failure;
        io.log(`DROP_LOGIN_RETRY ${attempt} since=${Math.round((now() - droppedAt!) / 1000)}s next=${pause / 1000}s ${String(failure).slice(0, 160)}`);
        await sleep(pause);
        if (io.droppedAt() !== droppedAt) throw failure;
    }
}

/**
 * Logs `s` out and in again and returns the new session. The caller goes on with the returned session; the old one
 * is ended. latestSession(s) gives the new session to code that kept the old one.
 *
 * `beforeLogin` runs logged out, after the login's fleet claim and before it dials: a caller that waits for a world
 * event (a patrol, a respawn) spends the wait there. A login try that fails after it runs it again, so it must read
 * the clock on each call. `attempts` replaces RELOG_ATTEMPTS for a caller that cannot resume after a failed login.
 */
export async function relogSession(
    s: Session,
    opts: { sleep?: (ms: number) => Promise<unknown>; beforeLogin?: () => Promise<void>; attempts?: number } = {},
): Promise<Session> {
    const reopen = hooksOf(s)[RELOG_REOPEN];
    if (typeof reopen !== 'function') throw new Error(`relog: no reopen hook on ${s.name}`);
    const logout = hooksOf(s)[RELOG_LOGOUT];
    // While the relog runs, the end of `s` is planned: a stop watch (packages/workers/src/stop.ts) waits for the
    // new session. After a failed relog the end of `s` is the end of the run.
    setRelogPending(s, true);
    try {
        if (typeof logout === 'function') await logout();
        else await relogLogout(s);
        const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
        const attempts = opts.attempts ?? RELOG_ATTEMPTS;
        if (opts.beforeLogin) setLoginWait(s.name, opts.beforeLogin);
        let gateMs = 0;
        for (let attempt = 1; ; attempt++) {
            try {
                const next = await reopen();
                setSuccessor(s, next);
                return next;
            } catch (error) {
                if (RELOG_GATE_WAIT.test(String(error)) && gateMs < RELOG_GATE_WAIT_MS) {
                    if (!gateMs) logOf(s)(`RELOG_GATE_WAIT max=${RELOG_GATE_WAIT_MS / 1000}s ${String(error).slice(0, 160)} bot=${s.name}`);
                    gateMs += RELOG_GATE_PAUSE_MS;
                    attempt--; // The gate refused before the claim and the login, so no login try is spent.
                    await sleep(RELOG_GATE_PAUSE_MS);
                    continue;
                }
                if (attempt >= attempts || !RELOG_RETRY.test(String(error))) throw error;
                const step = Math.min(attempt, 10);
                await sleep(RELOG_CLAIM_RETRY.test(String(error)) ? 1000 * step : 100 * step);
            }
        }
    } finally {
        if (opts.beforeLogin) setLoginWait(s.name, null);
        setRelogPending(s, false);
    }
}

/**
 * The sessions a settle logs out: a session that a relog replaced gives its latest session, and a session that a
 * relog logged out with no replacement (a failed login) is dropped.
 */
export function settleTargets<T extends Session>(sessions: readonly T[]): T[] {
    const out = new Set<T>();
    for (const s of sessions) {
        const cur = latestSession(s);
        if (!isRelogEnded(cur)) out.add(cur);
    }
    // An owner stop can supply both handles. Only the owner can perform a real logout.
    for (const s of out) {
        const owner = borrowedFrom(s);
        if (owner && out.has(owner as T)) out.delete(s);
    }
    return [...out];
}
