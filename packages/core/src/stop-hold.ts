// A script holds the stop of its session (a stop file, an abort flag, a lost lease) for a part that a stop must not cut:
// a fight in a closed room. The server takes no logout for 16 ticks after each attack of an NPC, also when a protection
// prayer sets the damage to 0 (logout.ts), so only the end of the fight gives a logout. An escape in such a room walks
// into a closed door while the script still fights, and the two send inputs against each other.
// The stop asks and waits (stopWaits, awaitStopHold). At its next safe place the script sees the request (stopAsked),
// sends nothing more and releases the hold with `stay`: the stop then presses logout where the account stands.
import type { Session } from './inprocess';
import { waitTicks, waitUntil } from './ticks';
import { unwrapGuarded } from './worker-execution';

/** The ticks that a stop waits for a hold, from its first request: longer than any one fight of a quest. */
export const STOP_HOLD_TICKS = 300;

export interface StopHold {
    /** Ends the hold. `stay`: the account stands at a safe place and the script sends nothing more. */
    release(o?: { stay?: boolean }): void;
}

interface Entry { holds: Set<object>; askedAt?: number; stay: boolean }
type HoldSession = Pick<Session, 'sdk' | 'tick' | 'onTick' | 'ended'>;
const entries = new WeakMap<object, Entry>();
const entryOf = (sdk: object): Entry => {
    const key = unwrapGuarded(sdk);
    let e = entries.get(key);
    if (!e) entries.set(key, e = { holds: new Set(), stay: false });
    return e;
};

export function holdSessionStop(sdk: object): StopHold {
    const e = entryOf(sdk), token = {};
    e.holds.add(token);
    e.stay = false;
    return { release: o => { if (e.holds.delete(token) && !e.holds.size) e.stay = o?.stay === true; } };
}

/** True from the first request of a stop. */
export const stopAsked = (sdk: object): boolean => entries.get(unwrapGuarded(sdk))?.askedAt !== undefined;

/** True when the script gave way to the stop at a safe place: the stop needs no escape. */
export const stopStays = (sdk: object | null | undefined): boolean =>
    !!sdk && typeof sdk === 'object' && entries.get(unwrapGuarded(sdk))?.stay === true;

/** A stop asks: true while it must wait for a hold. The first request starts the limit of `maxTicks`. */
export function stopWaits(s: Pick<HoldSession, 'sdk' | 'tick'>, maxTicks = STOP_HOLD_TICKS): boolean {
    const e = entryOf(s.sdk), now = s.tick();
    e.askedAt ??= now;
    return e.holds.size > 0 && now - e.askedAt < maxTicks;
}

/** Waits until the script lets the stop go on: a release, a death, the end of the session or the limit. */
export async function awaitStopHold(s: HoldSession, maxTicks = STOP_HOLD_TICKS): Promise<{ stay: boolean; ticks: number }> {
    if (!s.sdk || typeof s.tick !== 'function') return { stay: false, ticks: 0 };
    const from = s.tick();
    const dead = (): boolean => s.sdk.getState()?.player?.isDead === true;
    if (stopWaits(s, maxTicks)) await waitUntil(s, () => dead() || !stopWaits(s, maxTicks), { timeoutTicks: maxTicks });
    return { stay: stopStays(s.sdk), ticks: s.tick() - from };
}

export interface ScriptStopHold {
    /**
     * A safe place between two fights. A stop that waits goes on where the account stands: the script sends nothing
     * more and ends. With no stop asked, the script goes on and keeps the hold.
     */
    safePoint(): Promise<void>;
    /** True when a stop waits: the script can turn to a nearer safe place. */
    asked(): boolean;
    release(): void;
}

/**
 * The script's side. `start` begins a part that a stop must not cut; a stop that was asked before it ends the script
 * there. `ended` ends the script after the stop closed its session. `releaseAll` frees what a failed fight left.
 */
export function scriptStopHolds(s: HoldSession, ended: () => Promise<unknown>): { start(): Promise<ScriptStopHold>; releaseAll(): void } {
    const open = new Set<StopHold>();
    const free = (hold: StopHold, stay: boolean): void => { open.delete(hold); hold.release({ stay }); };
    const giveWay = async (hold?: StopHold): Promise<void> => {
        if (!stopAsked(s.sdk)) return;
        if (hold) free(hold, true);
        await waitTicks(s, STOP_HOLD_TICKS);
        await ended();
    };
    return {
        async start() {
            await giveWay();
            const hold = holdSessionStop(s.sdk);
            open.add(hold);
            return { safePoint: () => giveWay(hold), asked: () => stopAsked(s.sdk), release: () => free(hold, false) };
        },
        releaseAll() { for (const hold of [...open]) free(hold, false); },
    };
}
