import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isAnyWindowOpen } from './windows';

// The logout click interval when no tick clock paces it. It is shorter than one live tick (LIVE_TICK_MS), so every
// tick gets at least one click.
export const LOGOUT_RETRY_MS = 300;

// logout.rs2 combat_preventlogout blocks the 16 ticks after a hit, even with protection.
export const LOGOUT_QUIET_TICKS = 17;
export function logoutQuiet(now: number, lastHit: number, inCombat: boolean) {
    return !inCombat && (lastHit === -1 || now - lastHit >= LOGOUT_QUIET_TICKS);
}

// A closed socket does not log an account out: the engine keeps the player in the world until
// TIMEOUT_NO_CONNECTION (500 ticks, ~200 s at the 400 ms live tick), and playtime keeps counting every tick it is in the
// world. A specialist must press the logout button, which runs [if_button,logout:try_logout] -> p_logout
// (content/scripts/login_logout/logout.rs2:11). The server refuses it in a duel, on a gnomeball pitch, and
// for 10 s after combat (combat_preventlogout), so callers must not be fighting.

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
let pack: Map<string, number> | null = null;

export function componentId(name: string): number {
    if (!pack) {
        pack = new Map();
        const text = readFileSync(join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content', 'pack', 'interface.pack'), 'utf8');
        for (const line of text.split(/\r?\n/)) {
            const eq = line.indexOf('=');
            if (eq > 0) pack.set(line.slice(eq + 1), Number(line.slice(0, eq)));
        }
    }
    const id = pack.get(name);
    if (id === undefined) throw new Error(`no interface component ${name}`);
    return id;
}

// Clicks logout once per retry interval (or once per game tick in SIM_LOCKSTEP=1 when `onTick` is exposed), and keeps
// retrying through the combat window until the server ends the session or the timeout/tick budget runs out.
// One click is not enough: World.ts:844-853 drops a logout request made inside the combat window
// (preventLogoutUntil, 16 ticks after combat per logout.rs2:27) instead of keeping it. No click is ever
// awaited past the deadline, so a stuck action queue cannot hang this. A caller with a retreat can interrupt retries
// when an attacker follows. An interrupted window is never a server end reason.
export async function logout(
    s: {
        sdk: {
            sendClickComponent(id: number): Promise<unknown>;
            sendCloseModal?: () => Promise<unknown>;
            getState?: () => { inGame?: boolean; modalOpen?: boolean; dialog?: { isOpen?: boolean } | null; interface?: { isOpen?: boolean } | null; bank?: { isOpen?: boolean } | null; shop?: { isOpen?: boolean } | null; trade?: { isOpen?: boolean } | null; ge?: { isOpen?: boolean } | null } | null;
        };
        direct?: (action: { type: 'closeModal'; reason: string }) => Promise<unknown>;
        ended: Promise<{ reason: string }>;
        onTick?: (cb: () => void) => () => void;
        outBufferPos?: () => number;
    },
    ms: number,
    opts: { retryMs?: number; lockstep?: boolean; interrupt?: () => boolean } = {},
): Promise<string> {
    const id = componentId('logout:try_logout');
    // A click in every live tick (LOGOUT_RETRY_MS). try_logout ends silently while the player is delayed (p_finduid ->
    // canAccess), and a skilling loop is delayed most ticks, so a 5-tick retry could keep landing in the delay (gather 9/10).
    // In lockstep mode, a fixed wall-clock sleep advances 25-60 ticks per retry as CPU speed varies, causing
    // tick-count and resource-drain drift; pacing retries on `onTick` keeps retry timing invariant to tick speed.
    const retry = opts.retryMs ?? LOGOUT_RETRY_MS;
    const tickMode = Boolean((opts.lockstep ?? process.env.SIM_LOCKSTEP === '1') && s.onTick);
    const maxTicks = Math.max(1, Math.ceil(ms / retry));
    const deadline = Date.now() + ms;
    let ended: string | null = null;
    let onEnd: (() => void) | undefined;
    void s.ended.then(e => { ended = e.reason; onEnd?.(); });
    const waitNext = (waitMs: number): Promise<boolean> => {
        if (!tickMode) {
            if (ended !== null) return Promise.resolve(true);
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeout = new Promise<boolean>(resolve => {
                timer = setTimeout(() => resolve(true), waitMs);
                timer.unref?.();
            });
            return Promise.race([s.ended.then(() => true), timeout]).finally(() => {
                if (timer !== undefined) clearTimeout(timer);
            });
        }
        if (ended !== null) return Promise.resolve(true);
        return new Promise<boolean>(resolve => {
            let settled = false;
            let off: (() => void) | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (allowRetry: boolean) => {
                if (settled) return;
                settled = true;
                onEnd = undefined;
                off?.();
                off = undefined;
                if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
                resolve(allowRetry);
            };
            onEnd = () => finish(false);
            if (ended !== null) { finish(false); return; }
            // In lockstep/tickMode, only a new game tick advances retries; the wall-clock timer is strictly the
            // overall deadline guard so a slow logout/save tick (> retryMs) never encodes a duplicate logout packet
            // on the same outputTick.
            timer = setTimeout(() => finish(false), waitMs);
            timer.unref?.();
            off = s.onTick!(() => finish(true));
            if (settled) { off?.(); off = undefined; }
        });
    };
    await Promise.resolve(); // let an already-ended session show before the first click
    let ticks = 0;
    let closedModalOnce = false;
    let pendingLogoutBytes = 0;
    let skippedUnflushed = false;
    while (ended === null && Date.now() < deadline && (!tickMode || ticks < maxTicks)) {
        if (ticks > 0 && opts.interrupt?.()) return 'interrupted';
        const st = s.sdk.getState?.();
        if (!tickMode || ticks === 0 || st?.inGame !== false) {
            // Rev 289 isComponentVisible rejects sidebar logout (2458) while a side modal (bank/shop/trade) is open,
            // and CloseModalHandler defers player.closeModal() to processQueues() after IfButtonHandler runs.
            // On the first open-modal tick, send CloseModal alone so the next tick clicks logout with 0 refused packets.
            let closedNow = false;
            if (isAnyWindowOpen(st)) {
                if (typeof s.sdk.sendCloseModal === 'function') {
                    void s.sdk.sendCloseModal().catch(() => {});
                    closedNow = true;
                } else if (typeof s.direct === 'function') {
                    void s.direct({ type: 'closeModal', reason: 'logout' }).catch(() => {});
                    closedNow = true;
                }
            }
            if (!closedNow || closedModalOnce) {
                // In lockstep, a tick-0 logout encoded after the prior tick flushed stays in conn.out until the next
                // tick's flush; avoid stacking a duplicate IfButton(2458) into that same TCP write (USER_EVENT_CAP=5).
                const curOut = tickMode && s.outBufferPos ? s.outBufferPos() : 0;
                if (pendingLogoutBytes > 0 && curOut >= pendingLogoutBytes && !skippedUnflushed) {
                    skippedUnflushed = true;
                    pendingLogoutBytes = 0;
                } else {
                    skippedUnflushed = false;
                    void s.sdk.sendClickComponent(id).catch(() => {});
                    pendingLogoutBytes = tickMode && s.outBufferPos ? s.outBufferPos() : 0;
                }
            } else {
                pendingLogoutBytes = 0;
            }
            if (closedNow) closedModalOnce = true;
            ticks++;
        }
        const remaining = Math.max(0, deadline - Date.now());
        if (!(await waitNext(tickMode ? remaining : Math.min(retry, remaining)))) break;
    }
    // The engine sends LOGOUT and closes the socket; under load the lite session can see the closed socket before
    // it reads the packet and end as 'disconnected' (seen: bankx8v0r3, engine log showed a full P_LOGOUT).
    return ended ?? 'timeout';
}
