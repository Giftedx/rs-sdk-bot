// A wait spent logged out. The boards count logged-in ticks only (World.ts advancePlaytime runs in the player loop).
// A relog costs each open board the 6-tick relog penalty plus the login's logged-in ticks (relog-cost.ts). So a worker
// that must wait longer than that for a shop restock or a respawn ends its run, with `wait_offline=<ticks>` in its
// RESULT line, instead of waiting in game.
// The runner that started it (scripts/ironman-live-run/plan-row-live.ts) waits that long with no login, then runs
// the step again, at most OFFLINE_WAIT_MAX_RERUNS times, and stops when a rerun repeats the previous result. A contested
// wait goes on for OFFLINE_CONTESTED_MAX_TICKS while its plays stay cheap.

import { relogTicksPerBoard } from './relog-cost';
import { LIVE_TICK_MS } from './websocket-proxy';

export const OFFLINE_WAIT_MAX_RERUNS = 5;
/** The longest wait a worker may ask for: 20 minutes at the live tick. */
export const OFFLINE_WAIT_MAX_TICKS = 3_000;

export const waitOfflineText = (ticks: number): string => `wait_offline=${Math.round(ticks)}`;
/** One look at a shelf in an hour: the longest wait of `wait_restock`, and how often a step may ask for one. */
export const RESTOCK_LOOK_TICKS = 9_000, RESTOCK_MAX_RERUNS = 12;
/** The longest wait of `wait_restock`: 4 hours, for a shelf that gets one wait and no looks between (legends-prep.ts lundailThinWait). */
export const RESTOCK_WAIT_MAX_TICKS = 36_000;
/** A wait for a shelf that gives one unit in many ticks (restockWait counts it). The row has nothing better to do logged in. */
export const waitRestockText = (ticks: number): string => `wait_restock=${Math.round(ticks)}`;
const isRestockWait = (result: string): boolean => /(?:^|[\s(\[])wait_restock=\d/.test(result);

/** A step that waits for more than one shelf names each in its result (`shelf=laws`), and each has its own count of RESTOCK_MAX_RERUNS. */
export const shelfText = (name: string): string => `shelf=${name}`;
export const waitedShelf = (result: string): string | undefined => (isRestockWait(result) ? /(?:^|\s)shelf=(\w+)/.exec(result)?.[1] : undefined);

/** The wall time of a logged-out wait of `ticks` live ticks. */
export const offlineWaitMs = (ticks: number): number => ticks * LIVE_TICK_MS;

/** The logged-out wait a RESULT line asks for, in ticks, or null for none. */
export function parseWaitOffline(result: string): number | null {
    // Workers also write the token in brackets, as in "shelf drained (wait_offline=300)".
    const m = result.match(/(?:^|[\s(\[])wait_(?:offline|restock)=(\d+)(?=$|[\s)\],;.])/);
    if (!m) return null;
    const ticks = Number(m[1]);
    return ticks > 0 ? Math.min(ticks, isRestockWait(result) ? RESTOCK_WAIT_MAX_TICKS : OFFLINE_WAIT_MAX_TICKS) : null;
}

/**
 * The world ticks from the end of a logged-out wait to the first tick of the new session. Live, 8 relogs of FastHaggis
 * took 2.0 to 6.5 s from `connecting` to `ready` (.practice/live/session-lifecycle receipts), which is 5 to 17 ticks: the
 * upper end, so a login that aims at a world event is early and not late. A lockstep login takes 2 ticks.
 */
export const LIVE_DIAL_TICKS = 17;
export const PRACTICE_DIAL_TICKS = 3;

/** Runs the parked practice world `ticks` ticks with nobody logged in (packages/practice/src/save-endpoint.ts). `site`: the box of a contested site, which is empty at the next login. */
export async function practiceOfflineWait(port: number, ticks: number, fetchFn: typeof fetch = fetch, site?: { minX: number; maxX: number; minZ: number; maxZ: number }): Promise<{ start: number; tick: number }> {
    const out = await fetchFn(`http://127.0.0.1:${port}/offline/${ticks}${site ? `?clear=${site.minX},${site.maxX},${site.minZ},${site.maxZ}` : ''}`, { method: 'POST', signal: AbortSignal.timeout(ticks * 10 + 30_000) });
    if (!out.ok) throw Error(`Practice offline wait failed: ${out.status} ${await out.text()}`);
    const { start, tick } = await out.json() as { start: number; tick: number };
    if (tick - start !== ticks) throw Error('Incorrect offline world tick count');
    const { advancePracticeShopWait } = await import('./shop-memory');
    advancePracticeShopWait(offlineWaitMs(ticks));
    return { start, tick };
}

/** Waits until a practice world has run `ticks` ticks more. Other accounts are logged in and run it, so practiceOfflineWait cannot. */
export async function practiceSharedWait(port: number, ticks: number, fetchFn: typeof fetch = fetch, sleep: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms)): Promise<void> {
    const read = async () => (await (await fetchFn(`http://127.0.0.1:${port}/tick`, { signal: AbortSignal.timeout(5_000) })).json() as { tick: number }).tick;
    const end = await read() + ticks;
    while (await read() < end) await sleep(2);
}

/** World ticks since the clock started, logged in or out, and a logged-out wait on the same clock. */
export interface OfflineClock {
    elapsed(): number;
    wait(ticks: number): Promise<void>;
    /** Ticks from the end of a wait to the new session's first tick, at most. */
    dialTicks: number;
}

/**
 * The clock for a relog that aims at a world event (relogSession `beforeLogin`). Live, the world runs on the wall clock.
 * In a lockstep bench the world stands still with nobody logged in, so the wait runs it through the bench's save port.
 * null when the world cannot be timed logged out: a bench with no such port, or one whose NPCs stop with no player near
 * (SIM_NPC_NEAR).
 */
export function offlineClock(o: {
    live: boolean;
    /** Logged-in ticks of the session that logs out. */
    tick: () => number;
    env?: Readonly<Record<string, string | undefined>>;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
    fetchFn?: typeof fetch;
}): OfflineClock | null {
    const env = o.env ?? process.env, now = o.now ?? Date.now;
    if (o.live) {
        const t0 = now(), sleep = o.sleep ?? ((ms: number) => Bun.sleep(ms));
        return {
            elapsed: () => (now() - t0) / LIVE_TICK_MS,
            wait: async ticks => { if (ticks > 0) await sleep(offlineWaitMs(ticks)); },
            dialTicks: LIVE_DIAL_TICKS,
        };
    }
    const shared = Number(env.PRACTICE_TICK_PORT);
    if (env.SIM_LOCKSTEP === '1' && Number.isInteger(shared) && shared > 0) {
        const t0 = o.tick();
        let run = 0;
        return {
            elapsed: () => o.tick() - t0 + run,
            wait: async ticks => {
                const n = Math.round(ticks);
                if (n < 1) return;
                await practiceSharedWait(shared, n, o.fetchFn, o.sleep);
                run += n;
            },
            dialTicks: PRACTICE_DIAL_TICKS,
        };
    }
    const port = Number(env.BENCH_SNAPSHOT_PORT);
    if (env.SIM_LOCKSTEP !== '1' || !Number.isInteger(port) || port < 1 || Number(env.SIM_NPC_NEAR ?? 0) > 0) return null;
    const t0 = o.tick();
    let run = 0;
    return {
        elapsed: () => o.tick() - t0 + run,
        wait: async ticks => {
            const n = Math.round(ticks);
            if (n < 1) return;
            await practiceOfflineWait(port, n, o.fetchFn);
            run += n;
        },
        dialTicks: PRACTICE_DIAL_TICKS,
    };
}

/**
 * The logged-out ticks to wait before the dial, so that the first tick of the new session is on or just before the next
 * of `events` (ticks from the clock's start; each repeats every `period` ticks). An event that the dial can no longer
 * reach gives its next repeat: the wait is logged out and costs no board tick, and a login after the event does.
 */
export function waitForEvent(events: readonly number[], period: number, elapsed: number, dialTicks: number): number {
    if (!events.length) return 0;
    const first = elapsed + dialTicks;
    let best = Infinity;
    for (const e of events) {
        const k = Math.max(0, Math.ceil((first - e) / period));
        best = Math.min(best, e + k * period);
    }
    return best - first;
}

export const OFFLINE_WAIT_RERUN_DEFAULT_TICKS = 10;

/**
 * Whether the runner waits logged out and reruns the step: a wait was asked for and reruns are left. A rerun whose
 * result repeats the previous result word for word made no progress (as "bought 0 of 9 Law rune" twice), so the
 * runner stops there instead of logging in again. `spent` takes a contested wait past OFFLINE_CONTESTED_MAX_RERUNS.
 */
export const shouldWaitOffline = (result: string, reruns: number, previous?: string, spent?: ContestedSpent): number | null => {
    const contested = isContestedWait(result);
    if (contested && reruns >= OFFLINE_CONTESTED_MAX_RERUNS) {
        const asked = spent && !contestedEnd(spent) ? parseWaitOffline(result) : null;
        return asked === null ? null : Math.max(asked, OFFLINE_WAIT_MAX_TICKS);
    }
    const cap = contested ? OFFLINE_CONTESTED_MAX_RERUNS : isRestockWait(result) ? RESTOCK_MAX_RERUNS : OFFLINE_WAIT_MAX_RERUNS;
    return reruns < cap && (contested || previous === undefined || previous.trim() !== result.trim()) ? parseWaitOffline(result) : null;
};

/**
 * A wait for a resource that another player takes on its respawn (live IronKilt plan-40: both Heroes' Guild runite
 * rocks depleted on two logins 2402 ticks apart). The same result again is not a fault: the resource comes back by
 * itself, and a later login finds it once the other player leaves. The crowd of a site changes with the hour, so after
 * OFFLINE_CONTESTED_MAX_RERUNS reruns the waits go on until a day of live time ends, and each lasts OFFLINE_WAIT_MAX_TICKS
 * or more. An empty play at the runite rocks is 2 ticks online, but one at a crowded Slayer camp is 85 to 260. So those
 * later plays also end when they were online for more than OFFLINE_CONTESTED_MAX_ONLINE ticks in all.
 */
export const CONTESTED_WORD = 'contested';
export const OFFLINE_CONTESTED_MAX_RERUNS = 36;
export const OFFLINE_CONTESTED_MAX_TICKS = 24 * 3_600_000 / LIVE_TICK_MS;
export const OFFLINE_CONTESTED_MAX_ONLINE = 500;
/**
 * What the contested waits in a row took since the last gain: `waited`, the ticks since the first of them, and `online`,
 * the logged-in ticks of the plays after OFFLINE_CONTESTED_MAX_RERUNS. No `online`: a play was not measured.
 */
export interface ContestedSpent { waited: number; online?: number }
/** What ends the contested waits after OFFLINE_CONTESTED_MAX_RERUNS reruns, or null while they go on. */
export const contestedEnd = (spent: ContestedSpent): 'day' | 'online' | 'unknown' | null =>
    spent.waited >= OFFLINE_CONTESTED_MAX_TICKS ? 'day' : spent.online === undefined ? 'unknown'
        : spent.online > OFFLINE_CONTESTED_MAX_ONLINE ? 'online' : null;
export const isContestedWait = (result: string): boolean => /(?:^|\s)contested(?=$|[\s)\],;.])/.test(result);

/** What the step has so far, in a contested result (`progress=4`). A higher number than in the result before starts the count of the reruns again. */
export const progressText = (n: number): string => `progress=${Math.round(n)}`;
const progressOf = (result: string): number => Number(/(?:^|\s)progress=(\d+)\b/.exec(result)?.[1] ?? NaN);
export const contestedProgress = (result: string, previous: string | undefined): boolean =>
    previous !== undefined && isContestedWait(result) && progressOf(result) > progressOf(previous);

/**
 * Counts the logged-out waits of a step that has another way out, by account and resource: 1 to `max`, then 0, which
 * starts the count again. A rerun is a new run of the step's script in the same row process, so the script's own
 * variables do not carry the count.
 */
const waitsAsked = new Map<string, number>();
export function nextWait(key: string, max: number): number {
    const n = (waitsAsked.get(key) ?? 0) + 1;
    if (n > max) { waitsAsked.delete(key); return 0; }
    waitsAsked.set(key, n);
    return n;
}
/** The waits of `key` that the count holds now. */
export const waitsOf = (key: string): number => waitsAsked.get(key) ?? 0;
/** Ends the count of `key`: the step has its resource. */
export const clearWaits = (key: string): void => { waitsAsked.delete(key); };

/** The longest wait that growingWait reaches by itself: 30 minutes at the live tick. */
export const GROWING_WAIT_TICKS = 4_500;
/**
 * Wait number `n` for a shelf whose units need `restock` ticks: 1, 2, 4, 8, ... times `restock`, up to GROWING_WAIT_TICKS. Logged-out time
 * costs nothing and each wait costs one relog, so the same relogs outlast a player who empties the shelf for some minutes.
 */
export const growingWait = (restock: number, n: number): number => Math.max(restock, Math.min(restock * 2 ** (n - 1), GROWING_WAIT_TICKS));

/**
 * The next logged-out wait for an item that a step cannot go on without, as the text for its RESULT line: the restock of
 * the units that are missing, longer at each look (growingWait). Null after `looks` waits: the step then ends with its own reason. The waits are of the kind
 * that the runner repeats RESTOCK_MAX_RERUNS times.
 */
export const SHELF_LOOKS = RESTOCK_MAX_RERUNS;
export function shelfWaitText(key: string, o: { missing: number; every: number }, looks = SHELF_LOOKS): string | null {
    const look = nextWait(`shelf:${key}`, looks);
    const ticks = growingWait(Math.max(1, o.missing) * o.every + RESPAWN_MARGIN_TICKS, look);
    return look ? `${waitRestockText(Math.min(ticks, RESTOCK_LOOK_TICKS))} look=${look}/${looks}` : null;
}
export const clearShelfWaits = (key: string): void => clearWaits(`shelf:${key}`);

const restocks = new Map<string, { waited: number; asked: number; left: number }>();
/**
 * The next logged-out wait for a shelf, or 0 to go on without it. `missing` units are still wanted, the visit `found` some and
 * `left` some, and the shelf gives one in `every` ticks. All waits of `key` together last `maxTicks` at most. `least` is the count
 * that pays for the login and the trip of one look. The wait ends when the next look, at the growth of the last one, finds fewer:
 * another player buys there.
 */
export function restockWait(key: string, o: { missing: number; found: number; left: number; every: number; maxTicks: number; least: number }): number {
    const last = restocks.get(key), waited = last?.waited ?? 0;
    const next = Math.max(0, Math.min(RESTOCK_LOOK_TICKS, o.missing * o.every, o.maxTicks - waited));
    const perTick = last ? (o.found - last.left) / last.asked : 1 / o.every;
    const ticks = perTick * next >= o.least ? next : 0;
    if (ticks > 0) restocks.set(key, { waited: waited + ticks, asked: ticks, left: o.left });
    else restocks.delete(key);
    return ticks;
}

/** Ticks added to a seen respawn so the rerun logs in after the resource is back, not on its respawn tick. */
export const RESPAWN_MARGIN_TICKS = 2;

/**
 * Watches resources that respawn (rocks, trees, NPCs). A resource seen up and then seen depleted has a known depletion
 * tick, so its wait is the rest of its respawn delay. A resource first seen depleted could have gone at any tick of
 * its delay, so its wait is the full delay: that wait is logged out and costs no board tick, while a short guess costs
 * one more login and scan.
 */
export interface RespawnWatch {
    observe(key: string, up: boolean, tick: number): void;
    /** Ticks until the first watched resource is back; 0 when one is up; the full delay when none was seen.
     *  `unseenTicks` is the wait for a resource first seen depleted. Where other players take each respawn within a few
     *  ticks, a full delay from an unknown tick misses it, so such a caller polls sooner. */
    remaining(respawnTicks: number, tick: number, unseenTicks?: number): number;
}

export function respawnWatch(): RespawnWatch {
    const state = new Map<string, { up: boolean; depletedAt?: number }>();
    return {
        observe(key, up, tick) {
            const prev = state.get(key);
            if (up) state.set(key, { up: true });
            else if (!prev) state.set(key, { up: false });
            else if (prev.up) state.set(key, { up: false, depletedAt: tick });
        },
        remaining(respawnTicks, tick, unseenTicks) {
            const full = Math.max(0, Math.round(respawnTicks));
            let best = full + RESPAWN_MARGIN_TICKS;
            for (const v of state.values()) {
                if (v.up) return 0;
                const left = v.depletedAt === undefined ? Math.min(full, unseenTicks ?? full) : Math.max(0, full - (tick - v.depletedAt));
                best = Math.min(best, left + RESPAWN_MARGIN_TICKS);
            }
            return best;
        },
    };
}

/**
 * Emit `wait_offline=<ticks>` only when incomplete and expected respawn wait exceeds rerun overhead. The rerun overhead
 * is never below the price of its relog (relog-cost.ts relogTicksPerBoard): a shorter wait is cheaper in game.
 */
export function offlineRespawnAsk(o: {
    waitTicks: number;
    rerunCostTicks?: number;
    targetMet?: boolean;
}): string | null {
    if (o.targetMet) return null;
    const wait = Math.round(o.waitTicks);
    if (!(wait > 0)) return null;
    const rerunCost = Math.max(relogTicksPerBoard(), Math.round(o.rerunCostTicks ?? OFFLINE_WAIT_RERUN_DEFAULT_TICKS));
    if (wait <= rerunCost) return null;
    return waitOfflineText(Math.min(wait, OFFLINE_WAIT_MAX_TICKS));
}
