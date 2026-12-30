// A script holds the stop of its session for a fight in a closed room. The server takes no logout for 16 ticks after each
// attack of an NPC, also when a protection prayer sets the damage to 0 (logout.ts), so only the end of the fight gives a
// logout, and an escape in such a room walks into a closed door.
//
// The stop waits only while three conditions are true, and it reads them again on each tick (stopWaits):
// - the script registered the hold for its fight, and it still plays: a step that was ended (worker-execution.ts) holds
//   nothing,
// - the reason is a planned stop (stopMayWait). Low Hitpoints, a lost link, a script that does not go on, the end of the
//   process and each reason that is not named here do not wait,
// - the account is safe (hp-floor.ts `safe`): enough Hitpoints, no escape, and food in the pack or a protection prayer
//   that lets no hit through. A `calm` hold is for a place where nothing can kill, such as a talk, and it needs no food.
//   A `closed` hold is for a room with no way out: it lasts down to the Hitpoints floor.
//
// A script also holds the stop for a talk that the server plays one time only: a stage that moves before the talk gives
// its item (quest-druidspirit.ts).
// The first one that ends also ends the hold for good, and the escape starts on that tick.
//
// At its next safe place the script sees the request (stopAsked), sends nothing more and releases the hold with `stay`:
// the stop then presses logout where the account stands.
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import { hpFloorOf } from './hp-floor';
import type { Session } from './inprocess';
import { borrowedFrom } from './relog-chain';
import { waitTicks, waitUntil } from './ticks';
import { unwrapGuarded } from './worker-execution';

/** The ticks that a stop waits for a hold, from its first request: longer than any one fight of a quest. */
export const STOP_HOLD_TICKS = 300;

/** The planned stops of the tick check of openBot (bot/rules.ts stopReasonOf). */
export const STOP_FILE = 'stop file', LEASE_LOST = 'fleet controller lease unavailable';
/**
 * The first words of an abort flag (scripts/ironman-live-run/live-flags.ts) that somebody planned. The live watch writes
 * an anomaly without them.
 */
export const PLANNED_STOP = 'planned stop:';

/** True for the reason of a stop that can wait for the end of a fight. */
export const stopMayWait = (reason: string): boolean =>
    reason === STOP_FILE || reason === LEASE_LOST || reason.startsWith(`LIVE_ANOMALY_ABORT: ${PLANNED_STOP}`);

export interface StopHold {
    /** Ends the hold. `stay`: the account stands at a safe place and the script sends nothing more. */
    release(o?: { stay?: boolean }): void;
}

type HoldSession = Pick<Session, 'sdk' | 'tick' | 'onTick' | 'ended'>;
/**
 * `holds`: each hold with the signal that ends its step. `over`: a stop went on. `asked` and `lastAsk`: the first and the
 * last tick on which a stop asked. `waiting` wakes each stop that waits.
 */
interface Entry { holds: Map<object, { ended?: AbortSignal; calm: boolean; closed: boolean }>; stay: boolean; over: boolean; asked: number; lastAsk: number; waiting: Set<() => void> }
const entries = new WeakMap<object, Entry>();
const entryOf = (sdk: object): Entry => {
    const key = unwrapGuarded(sdk);
    let e = entries.get(key);
    if (!e) entries.set(key, e = { holds: new Map(), stay: false, over: false, asked: 0, lastAsk: -Infinity, waiting: new Set() });
    return e;
};
/** A stop that waits asks on each tick. One that asked before that was taken back. */
const stillAsks = (e: Entry, now: number): boolean => now - e.lastAsk <= 2;
const held = (e: Entry): boolean => [...e.holds.values()].some(h => !h.ended?.aborted);
const calm = (e: Entry): boolean => [...e.holds.values()].some(h => h.calm && !h.ended?.aborted);
const closed = (e: Entry): boolean => [...e.holds.values()].some(h => h.closed && !h.ended?.aborted);
/** The stop goes on for good, and each one that waits does so now, with no tick between. */
const goOn = (e: Entry): void => { e.over = true; for (const wake of e.waiting) wake(); };

export interface StopHoldOptions {
    /** Nothing can kill where the account stands: the hold needs no Hitpoints, food or protection prayer. */
    calm?: boolean;
    /** The fight is in a room with no way out: the hold needs only Hitpoints above the floor. */
    closed?: boolean;
}

export function holdSessionStop(sdk: object, o: StopHoldOptions = {}): StopHold {
    const e = entryOf(sdk), token = {};
    e.holds.set(token, { ended: executionContext.getStore()?.signal, calm: o.calm === true, closed: o.closed === true });
    e.stay = false;
    return {
        release: o => {
            if (!e.holds.delete(token) || e.holds.size) return;
            e.stay = o?.stay === true;
            if (e.waiting.size) goOn(e);
        },
    };
}

/** True while a stop waits, and from the tick on which it goes on. */
export function stopAsked(s: Pick<HoldSession, 'sdk' | 'tick'>): boolean {
    const e = entries.get(unwrapGuarded(s.sdk));
    return !!e && (e.over || stillAsks(e, s.tick()));
}

/** True when the script gave way to the stop at a safe place: the stop needs no escape. */
export const stopStays = (sdk: object | null | undefined): boolean =>
    !!sdk && typeof sdk === 'object' && entries.get(unwrapGuarded(sdk))?.stay === true;

/**
 * A stop asks with its reason: true while it must wait for a hold. The first `false` is final, also for each other stop
 * of the session.
 */
export function stopWaits(s: Pick<HoldSession, 'sdk' | 'tick'>, reason: string): boolean {
    // A step that ends hands its loan back, and the session plays on.
    if (!s.sdk || typeof s.tick !== 'function' || borrowedFrom(s as Session)) return false;
    const e = entryOf(s.sdk), now = s.tick();
    if (!stillAsks(e, now)) e.asked = now;
    e.lastAsk = now;
    if (!e.over && !(held(e) && now - e.asked < STOP_HOLD_TICKS && stopMayWait(reason) && (calm(e) || hpFloorOf(s)?.safe({ closed: closed(e) }) === true))) goOn(e);
    return !e.over;
}

/** Waits until the stop goes on. */
export function awaitStopHold(s: HoldSession, reason: string): Promise<void> {
    return new Promise((wake, failed) => {
        if (!stopWaits(s, reason)) return wake();
        entryOf(s.sdk).waiting.add(wake);
        waitUntil(s, () => !stopWaits(s, reason), { timeoutTicks: STOP_HOLD_TICKS }).then(() => wake(), failed);
    });
}

export interface ScriptStopHold {
    /**
     * A safe place between two fights. A stop that waits goes on where the account stands: the script sends nothing
     * more and ends. With no stop asked, the script goes on and keeps the hold.
     */
    safePoint(): Promise<void>;
    release(): void;
}

/**
 * The script's side. `start` begins a fight that a stop must not cut; a stop that was asked before it ends the script
 * there. `ended` ends the script after the stop closed its session. `releaseAll` frees what a failed fight left.
 */
export function scriptStopHolds(s: HoldSession, ended: () => Promise<unknown>): { start(o?: StopHoldOptions): Promise<ScriptStopHold>; releaseAll(): void } {
    const open = new Set<StopHold>();
    const free = (hold: StopHold, stay: boolean): void => { open.delete(hold); hold.release({ stay }); };
    const giveWay = async (hold?: StopHold): Promise<void> => {
        if (!stopAsked(s)) return;
        if (hold) free(hold, true);
        await waitTicks(s, STOP_HOLD_TICKS);
        await ended();
    };
    return {
        async start(o) {
            await giveWay();
            const hold = holdSessionStop(s.sdk, o);
            open.add(hold);
            return { safePoint: () => giveWay(hold), release: () => free(hold, false) };
        },
        releaseAll() { for (const hold of [...open]) free(hold, false); },
    };
}
