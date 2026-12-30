// Per-session monitors, hooks, readiness, logout, tick-stall and stand watches, and close cleanup.
import { executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import type { startEatGuard } from '../eat-guard';
import type { Session } from '../inprocess';
import { formatLedger, type startLedger } from '../ledger';
import { logout } from '../logout';
import type { startPrayerGuard } from '../prayer-guard';
import type { RandomEventWatch } from '../randomevents';
import type { startStatus } from '../status';
import type { createTickRecorder } from '../tick-record';
import { startStandWatch } from '../session-stand';
import { LIVE_TICK_STALL_MS, startTickStallWatch } from '../tick-stall';
import { waitUntil } from '../ticks';
import type { FinishDetail, OpenBotOptions } from './rules';

export const ledgers = new Map<Session, ReturnType<typeof startLedger>>();
export const statuses = new Map<Session, ReturnType<typeof startStatus>>();
export const stallWatches = new Map<Session, { stop(): void }>();
export const standWatches = new Map<Session, { stop(): void }>();
export const randomEvents = new Map<Session, RandomEventWatch>();
// A WeakMap: finish() and deathRecoveryOf() read it after the session ended, so nothing deletes an entry, and a long host
// process must not keep each dead session's object graph through it.
export const deathRecoveries = new WeakMap<Session, Promise<string>>();
/** The last tick alive of a session that ended in a death: the tile, what the account held, and the source of the most damage. */
export interface DeathRecord { readonly tick: number; readonly at: { readonly x: number; readonly z: number; readonly level: number }; readonly by: string; readonly combat: number; readonly held: ReadonlyMap<number, number> }
export const deathRecords = new WeakMap<Session, DeathRecord>();
export const deathRecordOf = (s: Session): DeathRecord | undefined => deathRecords.get(s);
export const prayerGuards = new Map<Session, ReturnType<typeof startPrayerGuard>>();
export const eatGuards = new Map<Session, ReturnType<typeof startEatGuard>>();
export const records = new Map<Session, NonNullable<ReturnType<typeof createTickRecorder>>>();
export const sessionLogs = new WeakMap<Session, (line: string) => void>();
// Points the settlement lines of a session (EVENTS, LOGOUT, LEDGER, RESULT) at a new log. A runner that carries one
// session from stage to stage (scripts/ironman-live-run/live-runner.ts) calls it with each stage's log: the log of the
// step that opened the session ends with that stage, so the LEDGER line of the whole session reached no stage log.
export function setSessionLog(s: Session, log: (line: string) => void): void { sessionLogs.set(s, log); }
// Makes `led` the ledger of `s`: settle() and closeWithin() then print it (openBot attaches each session's ledger here).
export function attachLedger(s: Session, led: ReturnType<typeof startLedger>): void { ledgers.set(s, led); }
// The session ledger's idle ticks by reason so far, or undefined for a session with no ledger. A worker reads it at the
// start and end of a leg and reports the difference (ledger.ts idleByDelta).
// The session's ledger. A stage runner keeps it to read the stage's own ticks after the session settled (ledger.ts
// stageLedgerLine).
export function ledgerOf(s: Session): ReturnType<typeof startLedger> | undefined { return ledgers.get(s); }
export function ledgerIdleByOf(s: Session): Record<string, number> | undefined { return ledgers.get(s)?.idleBy?.(); }
export const settling = new WeakSet<Session>();
export const settlements = new WeakMap<Session, Promise<boolean>>();

// An in-process runner (scripts/quest-chain.ts in a bot host) registers an account here: finish() for that account
// then settles (RESULT, logout) and reports to the runner instead of exiting the process, which holds other bots.
export const finishHooks = new Map<string, (ok: boolean, detail: FinishDetail) => void>();
export const openHooks = new Map<string, (name: string, opts?: OpenBotOptions) => Promise<Session>>();

// For a script that owns the prayers and needs them all off at its start (scripts/microbot-prayer-flick.ts).
export const releasePrayerGuard = async (s: Session): Promise<void> => {
    const guard = prayerGuards.get(s);
    prayerGuards.delete(s);
    await guard?.release();
};

// The session's random event watcher, so a script can pause its loop while busy() is true.
export const randomEventsOf = (s: Session): RandomEventWatch | undefined => randomEvents.get(s);

// The death recovery of a session that runs now, or undefined. An end step that walks waits for it first.
export const deathRecoveryOf = (s: Session): Promise<unknown> | undefined => deathRecoveries.get(s);

// The session as logout() takes it (logout.ts): the logout click, modal close, state reader, session end, and optional tick notifier.
export const logoutAdapter = (
    s: Pick<Session, 'direct' | 'ended'> & Partial<Pick<Session, 'onTick'>> & {
        sdk?: { getState?: () => ReturnType<Session['sdk']['getState']> };
        client?: unknown;
    },
) => {
    const outBuf = (s.client as { conn?: { out?: { pos?: unknown } } } | undefined)?.conn?.out;
    return {
        sdk: {
            sendClickComponent: (id: number) => s.direct({ type: 'clickComponent', componentId: id, reason: 'SDK' }),
            sendCloseModal: () => s.direct({ type: 'closeModal', reason: 'logout' }),
            ...(typeof s.sdk?.getState === 'function' ? { getState: () => s.sdk!.getState!() } : {}),
        },
        direct: (action: { type: 'closeModal'; reason: string }) => s.direct(action),
        ended: s.ended,
        ...(s.onTick ? { onTick: (cb: () => void) => s.onTick!(cb) } : {}),
        ...(outBuf && typeof outBuf.pos === 'number'
            ? { outBufferPos: () => (typeof outBuf.pos === 'number' ? outBuf.pos : 0) }
            : {}),
    };
};

// Logs one session out in game. The click skips the action queue, and is retried through the combat window.
// The result goes to this session's own lifecycle attempt; only its server end reason confirms logout.
export function logoutSession(s: Session): Promise<string> {
    return logout(logoutAdapter(s), 15_000).catch(e => `error ${String(e)}`).then(out => { s.lifecycle?.record('logout', out); return out; });
}

/** Stops all per-session monitors and timers when an intermediate session closes outside `settleOnce`. */
function cleanupClosedSession(s: Session): void {
    stallWatches.get(s)?.stop();
    stallWatches.delete(s);
    standWatches.get(s)?.stop();
    standWatches.delete(s);
    if (settling.has(s)) return;
    stopSessionMonitors(s);
}

/** Stops the status, ledger, guard, random-event and tick-record monitors of one session. */
export function stopSessionMonitors(s: Session): void {
    stallWatches.get(s)?.stop();
    stallWatches.delete(s);
    standWatches.get(s)?.stop();
    standWatches.delete(s);
    statuses.get(s)?.stop();
    statuses.delete(s);
    // A session closed outside the settlement still prints its ledger, so its logged-in ticks are not lost.
    const led = ledgers.get(s);
    if (led) sessionLogs.get(s)?.(`${formatLedger(led.stop())} at=${Date.now()} bot=${s.name}`);
    ledgers.delete(s);
    randomEvents.get(s)?.stop();
    randomEvents.delete(s);
    eatGuards.get(s)?.stop();
    eatGuards.delete(s);
    const guard = prayerGuards.get(s);
    if (guard) {
        prayerGuards.delete(s);
        void guard.release().catch(() => {});
    }
    const rec = records.get(s);
    if (rec) {
        records.delete(s);
        rec.end(typeof s.tick === 'function' ? s.tick() : 0, 'closed');
    }
}

/** Attaches a tick-stall watch that disarms automatically when `s.ended` settles or `closeWithin` closes `s`. */
export function attachTickStallWatch(
    s: Pick<Session, 'onTick' | 'ended' | 'tickIdleMs'>,
    onStall: (detail: string) => void,
    opts: Parameters<typeof startTickStallWatch>[2] = s.tickIdleMs === undefined ? {} : { ms: LIVE_TICK_STALL_MS },
): { stop(): void } {
    let watch: { stop(): void } | undefined;
    watch = startTickStallWatch(s, reason => {
        watch?.stop();
        stallWatches.delete(s as Session);
        onStall(reason);
    }, opts);
    stallWatches.set(s as Session, watch);
    const disarm = () => {
        stallWatches.get(s as Session)?.stop();
        stallWatches.delete(s as Session);
    };
    void s.ended.then(disarm, disarm);
    return watch;
}

/** Attaches a stand watch (session-stand.ts) that disarms when `s.ended` settles or `closeWithin` closes `s`. */
export function attachStandWatch(
    s: Parameters<typeof startStandWatch>[0] & Pick<Session, 'ended'>,
    onStand: (detail: string) => void,
    opts?: Parameters<typeof startStandWatch>[2],
): { stop(): void } {
    const watch = startStandWatch(s, detail => {
        standWatches.delete(s as Session);
        onStand(detail);
    }, opts);
    standWatches.set(s as Session, watch);
    const disarm = () => {
        standWatches.get(s as Session)?.stop();
        standWatches.delete(s as Session);
    };
    void s.ended.then(disarm, disarm);
    return watch;
}

/** What a kitten makes its owner say (server script quest_fluffs/scripts/pet.rs2). No other server script says it. */
const KITTEN_SAYS = /^I think it(?:'s (?:hungry|really hungry|feeling lonely)| wants some attention)[.!]$/;

/** The open box is a kitten's. It belongs to no script. */
export const kittenBoxOpen = (box: { isOpen?: boolean; allComponents?: readonly { text: string }[] } | null | undefined): boolean =>
    !!box?.isOpen && (box.allComponents ?? []).some(c => KITTEN_SAYS.test(c.text));

/**
 * Answers the box of a kitten on the tick that shows it. Gertrude's Cat leaves a kitten that follows the account, and a
 * timer opens its box at any time. While the box is open the server holds each click on the world, each fight and each
 * quest end, and the script waits for an answer that does not come. After the answer the server runs the held click.
 * `getDialog` shows no box meanwhile: a step that waits for the page of an NPC took the kitten's box for it, sent no
 * click, and the quest went on without its talk (Filliman in Nature Spirit).
 */
export function attachKittenBox(
    s: Pick<Session, 'onTick' | 'tick' | 'direct'> & { sdk: Pick<Session['sdk'], 'getState'> & Partial<Pick<Session['sdk'], 'getDialog'>> },
): void {
    const { sdk } = s;
    const read = sdk.getDialog;
    if (read) sdk.getDialog = () => {
        const box = read.call(sdk);
        return kittenBoxOpen(box) ? null : box;
    };
    let page = '', sentAt = 0;
    s.onTick(() => {
        const box = sdk.getState()?.dialog;
        if (!box?.isOpen || !box.pageId || !box.options[0]) return;
        if (box.pageId === page && s.tick() - sentAt < 4) return;
        if (!kittenBoxOpen(box)) return;
        page = box.pageId;
        sentAt = s.tick();
        const { index, componentId } = box.options[0];
        const guard = componentId === undefined ? undefined : { pageId: page, componentId };
        void Promise.resolve(s.direct({ type: 'clickDialogOption', optionIndex: index, reason: 'kitten box', guard })).catch(() => {});
    });
}

/** One quest gives 6 points at most (knowledge/quests.json). A larger step up from 0 is the login that sends the points. */
const LOGIN_POINTS = 10;
/**
 * Prints a QUEST_POINTS line on the tick that a quest gives its points. The Quest Points board of our score closes at 147
 * and the public list moves on with each later point, and only these ticks tell the two times of a live run
 * (scripts/ironman-live-run/stage-clock.ts). The server sends the points as varp 101.
 */
export function attachQuestPoints(s: Pick<Session, 'onTick' | 'tick' | 'name' | 'client'>, log: (line: string) => void): void {
    const read = () => (s.client as { varServ?: ArrayLike<number> } | undefined)?.varServ?.[101] ?? 0;
    let before = read();
    s.onTick(() => {
        const qp = read();
        if (qp === before) return;
        if (qp > before && !(before === 0 && qp > LOGIN_POINTS)) {
            (sessionLogs.get(s as Session) ?? log)(`QUEST_POINTS ${JSON.stringify({ bot: s.name, before, qp, tick: s.tick() })}`);
        }
        before = qp;
    });
}

// A session close can hang (seen: one proving run printed RESULT ok, then sat until the 300 s
// kill). Each close gets `ms`; the caller exits either way, and the engine saves on socket close.
export async function closeWithin(sessions: Pick<Session, 'close'>[], ms: number): Promise<{ closed: number; timedOut: number }> {
    let closed = 0;
    let timedOut = 0;
    await Promise.all(sessions.map(async s => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<false>(resolve => {
            timer = setTimeout(() => resolve(false), ms);
            timer.unref?.();
        });
        const done = await Promise.race([s.close().then(() => true, () => true), timeout]).finally(() => {
            if (timer !== undefined) clearTimeout(timer);
        });
        cleanupClosedSession(s as Session);
        if (done) closed++; else timedOut++;
    }));
    return { closed, timedOut };
}

export async function awaitBotReady(s: Session, log: (line: string) => void): Promise<void> {
    try {
        // A connection may finish opening after its owner has already stopped.
        executionContext.getStore()?.signal.throwIfAborted();
        const ready = await waitUntil(s, st => st?.inGame && !!st.player
            && (st.skills?.find((k: any) => k.name === 'Hitpoints')?.baseLevel ?? 0) > 0, { timeoutTicks: 100 });
        executionContext.getStore()?.signal.throwIfAborted();
        if (!ready) throw new Error(`${s.name} not in game after 100 ticks`);
    } catch (error) {
        s.lifecycle?.record('ready-failed', String(error));
        // The failed/cancelled readiness wait does not own a usable worker yet.
        // Keep its session cleanup outside that cancelled scope.
        await executionContext.exit(async () => {
            try { log(`LOGOUT ${await logoutSession(s)}`); }
            finally { await closeWithin([s], 5000); }
        });
        throw error;
    }
}
