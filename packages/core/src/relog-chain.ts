// The registries of bot/relog.ts with no imports, so low-level modules (packages/workers/src/stop.ts) can follow a
// relog chain without loading the session monitors.
import type { SessionCore as Session } from './session-types';

const successors = new WeakMap<object, Session>();
const relogEnded = new WeakSet<object>();
const pending = new WeakSet<object>();
const pendingNames = new Map<string, number>();

/** The session that replaced `s` through relogs, or `s` itself. */
export function latestSession<T extends Session>(s: T): T {
    let cur: Session = s;
    for (let next = successors.get(cur); next && next !== cur; next = successors.get(cur)) cur = next;
    return cur as T;
}

export const setSuccessor = (s: Session, next: Session): void => { successors.set(s, next); };

/** True for a session that relogLogout logged out: a later settle has nothing to log out. */
export const isRelogEnded = (s: Session): boolean => relogEnded.has(s);
export const markRelogEnded = (s: Session): void => { relogEnded.add(s); };

/** True from the start of relogSession(s) until it returns or throws: the end of `s` is planned. */
export const isRelogPending = (s: Session): boolean => pending.has(s);
export const setRelogPending = (s: Session, on: boolean): void => {
    if (pending.has(s) !== on) {
        const name = String(s.name).toLowerCase(), left = (pendingNames.get(name) ?? 0) + (on ? 1 : -1);
        if (left > 0) pendingNames.set(name, left); else pendingNames.delete(name);
    }
    if (on) pending.add(s); else pending.delete(s);
};
/** True while any session of this account relogs, for code that holds only the name (live-account-cap.ts). */
export const isAccountRelogPending = (name: string): boolean => pendingNames.has(name.toLowerCase());

/** The session that a loan (scripts/ironman-live-run/plan-row-live.ts borrowSession) was made of, or undefined for a real session. */
export const BORROWED_FROM = Symbol.for('rsbot.borrowedFrom');
export const borrowedFrom = <T extends Session>(s: T): T | undefined => (s as T & { [BORROWED_FROM]?: T })[BORROWED_FROM];

// The logged-out wait of a relog, by account name (relogSession `beforeLogin`). The login takes it after its fleet claim
// (inprocess/connect.ts), so the claim's own seconds pass inside the wait and do not move the login tick.
const loginWaits = new Map<string, () => Promise<void>>();

export function setLoginWait(name: string, wait: (() => Promise<void>) | null): void {
    if (wait) loginWaits.set(name.toLowerCase(), wait);
    else loginWaits.delete(name.toLowerCase());
}

/** The wait that the next login of this account must hold before it dials, or undefined. */
export const loginWaitOf = (name: string): (() => Promise<void>) | undefined => loginWaits.get(name.toLowerCase());

/** Logged-in ticks of `s` and every session that replaced it: a new session counts its ticks from 0. */
export function chainTick(s: Session): number {
    let total = 0;
    let cur: Session = s;
    for (let next = successors.get(cur); next && next !== cur; next = successors.get(cur)) {
        total += cur.tick?.() ?? 0;
        cur = next;
    }
    return total + (cur.tick?.() ?? 0);
}
