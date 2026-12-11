// The registries of bot/relog.ts with no imports, so low-level modules (packages/workers/src/stop.ts) can follow a
// relog chain without loading the session monitors.
import type { SessionCore as Session } from './session-types';

const successors = new WeakMap<object, Session>();
const relogEnded = new WeakSet<object>();
const pending = new WeakSet<object>();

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
export const setRelogPending = (s: Session, on: boolean): void => { if (on) pending.add(s); else pending.delete(s); };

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
