// A spotter account stands at the Heroes' Guild runite rocks and records the wall time each rock goes from up to mined
// out. A rock respawns rock_respawnrate (mine.dbrow runite_rock_table, 2400) scaled by the player count after that
// (general/scripts/player_count.rs2 scale_by_playercount: base * (4000 - players) / 4000), so the spotter measures the
// delay from each depletion it sees to the next respawn and the record carries the last one. The miner
// (scripts/route/rune-axe.ts) reads the record, waits logged out until just before the next respawn, logs in beside
// that rock and mines on the respawn tick. A lost race moves it to the next rock due back. Live IronKilt plan-40 found
// both rocks camped by five players. The spotter ends when the account it serves owns a rune axe (spotterEnd).
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { liveRoot } from '../../../core/src/practice-paths';
import { LIVE_TICK_MS } from '../../../core/src/websocket-proxy';
import { measuredRespawn as measuredRespawnTicks, nextDue, respawnSpotter, type SpotRecord, type SpotRock } from '../../../core/src/gather';
import { HEROES_RUNITE_ROCKS, RUNITE_ROCK_IDS, type RuniteRockLoc } from './mining';

export const RUNITE_SPOT_PATH = join(liveRoot(), 'runite-spot.json');
/** The spotter that writes RUNITE_SPOT_PATH. */
export const RUNITE_SPOTTER_SCRIPT = 'scripts/route/runite-spotter.ts';
/** A file that ends the spotter. Only a file written after the spotter started ends it (spotterEnd). */
export const SPOT_DONE_PATH = join(liveRoot(), 'runite-spot.done');
/** The rune axe: the spotter ends when the account it serves holds, wears or banks one. */
export const SPOT_RUNE_AXE = 1359;
/** How often the spotter reads the done file and the served account's status row. */
export const SPOT_END_CHECK_MS = 5_000;
/** The server's runite respawn delay (mine.dbrow runite_rock_table rock_respawnrate). */
export const SPOT_RESPAWN_TICKS = 2400;
/** A record older than this means the spotter is gone. */
export const SPOT_FRESH_MS = 20_000;
/** Ticks before a respawn that the miner's logged-out wait ends: covers the login and the step to the rock. */
export const SNIPE_LEAD_TICKS = 25;
/** The longest online wait for a respawn the spotter timed. */
export const SNIPE_ONLINE_MAX_TICKS = 40;
/** Ticks after a timed respawn that the miner still waits for the rock to show. */
export const SNIPE_LATE_TICKS = 5;

/** One rock in a spot record (gather/respawn-race.ts SpotRock). */
export type { SpotRock };
export type RuniteSpot = SpotRecord;

/** A measured respawn delay, or null outside the delays the server can give (1 to SPOT_RESPAWN_TICKS ticks). */
export function measuredRespawn(depletedAtMs: number, upAtMs: number, tickMs: number, maxTicks = SPOT_RESPAWN_TICKS): number | null {
    return measuredRespawnTicks(depletedAtMs, upAtMs, tickMs, maxTicks);
}

/** The stand tile beside each rock: the miner logs in or waits here before the respawn. */
export const SNIPE_STANDS: Readonly<Record<string, { x: number; z: number; level: number }>> = {
    '2937,9882': { x: 2937, z: 9883, level: 0 },
    '2941,9884': { x: 2940, z: 9884, level: 0 },
};

export function rockUp(locs: readonly RuniteRockLoc[], r: { x: number; z: number; level: number }): boolean | null {
    const here = locs.filter(l => l.x === r.x && l.z === r.z && l.level === r.level);
    if (here.length === 0) return null;
    return here.some(l => RUNITE_ROCK_IDS.includes(l.id) && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)));
}

export interface RockSpotterOptions {
    rocks: readonly { x: number; z: number; level: number }[];
    /** True for a rock up, false for one mined out, null when its tile is not in view. */
    isUp: (locs: readonly RuniteRockLoc[], r: { x: number; z: number; level: number }) => boolean | null;
    tickMs?: number;
    respawnTicks?: number;
    /** The server's longest respawn delay: a longer gap is not a measurement. */
    maxRespawnTicks?: number;
    /**
     * A watcher that logs out sees gaps. A change seen more than this many ticks after the last look at the rock has
     * an unknown time: it gives no depletion time and no measurement. Default: no gaps (a standing spotter).
     */
    continuityTicks?: number;
    /** Records `downSinceMs` for a rock first seen mined out, and drops a depletion time one respawn old. */
    trackUnknown?: boolean;
    /** The last record, so depletion times outlast a logout. */
    seed?: RuniteSpot | null;
}

/** Tracks rocks from one watcher's frames. A rock seen up and then mined out gets its depletion time. */
export function rockSpotter(o: RockSpotterOptions) {
    return respawnSpotter<readonly RuniteRockLoc[]>({
        ...o,
        tiles: o.rocks,
        tickMs: o.tickMs ?? LIVE_TICK_MS,
        maxRespawnTicks: o.maxRespawnTicks ?? SPOT_RESPAWN_TICKS,
    });
}

/**
 * Tracks the Heroes' Guild runite rocks from a standing spotter's frames. `seed` is the last record (readSpotSeed): a
 * restarted spotter keeps the depletion time of each rock still down, so the miner keeps its timed wait. A rock first
 * seen down gets `downSinceMs`, which gives the miner a latest return (respawnBound).
 */
export const runiteSpotter = (tickMs = LIVE_TICK_MS, respawnTicks?: number, seed?: RuniteSpot | null) =>
    rockSpotter({ rocks: HEROES_RUNITE_ROCKS, isUp: rockUp, tickMs, respawnTicks, trackUnknown: true, seed });

export function writeRuniteSpot(spot: RuniteSpot, path = RUNITE_SPOT_PATH): void {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(spot));
    renameSync(tmp, path);
}

/** The spotter's record, or null when it is missing or older than `freshMs`. */
export function readRuniteSpot(nowMs: number, path = RUNITE_SPOT_PATH, freshMs = SPOT_FRESH_MS): RuniteSpot | null {
    if (!existsSync(path)) return null;
    try {
        const spot = JSON.parse(readFileSync(path, 'utf8')) as RuniteSpot;
        if (!Number.isFinite(spot.at) || nowMs - spot.at > freshMs || !Array.isArray(spot.rocks)) return null;
        return spot;
    } catch {
        return null;
    }
}

/**
 * The last record as the seed of a restarted spotter, or null when it is missing or one respawn old: every time in it
 * is then past. The spotter drops the time of a rock it sees still down one respawn after that time (trackUnknown).
 */
export function readSpotSeed(nowMs: number, path = RUNITE_SPOT_PATH): RuniteSpot | null {
    const spot = readRuniteSpot(nowMs, path, Infinity);
    if (!spot) return null;
    const tickMs = spot.tickMs > 0 ? spot.tickMs : LIVE_TICK_MS;
    return nowMs - spot.at <= (spot.respawnTicks ?? SPOT_RESPAWN_TICKS) * tickMs ? spot : null;
}

/**
 * The next rock to mine and the ticks until it is up: 0 for a rock up now, else the respawn left of a rock with a
 * known depletion time. Null when no rock is up and no depletion time is known.
 */
export function nextSnipe(spot: RuniteSpot, nowMs: number, respawnTicks = SPOT_RESPAWN_TICKS): { x: number; z: number; dueTicks: number } | null {
    return nextDue(spot.tickMs > 0 ? spot : { ...spot, tickMs: LIVE_TICK_MS }, nowMs, respawnTicks, SNIPE_LATE_TICKS);
}

/**
 * The latest tick that a rock first seen mined out is back, for rocks with no depletion time (`downSinceMs` plus one
 * respawn). Null when no such rock is on record.
 */
export function respawnBound(spot: RuniteSpot, nowMs: number, respawnTicks = SPOT_RESPAWN_TICKS): { x: number; z: number; dueTicks: number } | null {
    const tickMs = spot.tickMs > 0 ? spot.tickMs : LIVE_TICK_MS;
    let best: { x: number; z: number; dueTicks: number } | null = null;
    for (const r of spot.rocks) {
        if (r.up !== false || r.depletedAtMs !== undefined || r.downSinceMs === undefined) continue;
        const due = Math.ceil((r.downSinceMs + (spot.respawnTicks ?? respawnTicks) * tickMs - nowMs) / tickMs);
        if (!best || due < best.dueTicks) best = { x: r.x, z: r.z, dueTicks: due };
    }
    return best;
}

/**
 * The rock the miner waits for: the earlier of a timed respawn (nextSnipe) and the latest return of a rock first seen
 * down (respawnBound). The bound rock is back by its due tick, so it ends the wait when no rock is timed. `known` is
 * false for a bound. Null when the record has neither.
 */
export function snipeTarget(spot: RuniteSpot, nowMs: number, respawnTicks = SPOT_RESPAWN_TICKS): { x: number; z: number; dueTicks: number; known: boolean } | null {
    const known = nextSnipe(spot, nowMs, respawnTicks);
    const bound = respawnBound(spot, nowMs, respawnTicks);
    if (known && (!bound || known.dueTicks <= bound.dueTicks)) return { ...known, known: true };
    return bound ? { ...bound, known: false } : null;
}

/** What the miner does with no minable rock and a fresh spotter record. */
export function snipeStep(next: { x: number; z: number; dueTicks: number } | null):
    | { action: 'wait'; stand: { x: number; z: number; level: number } }
    | { action: 'leave'; waitTicks: number }
    | null {
    if (!next) return null;
    const stand = SNIPE_STANDS[`${next.x},${next.z}`] ?? { x: next.x, z: next.z + 1, level: 0 };
    if (next.dueTicks <= SNIPE_ONLINE_MAX_TICKS) return { action: 'wait', stand };
    return { action: 'leave', waitTicks: next.dueTicks - SNIPE_LEAD_TICKS };
}

/**
 * The priming step while the miner waits beside a rock: knife on a log + "Make 1" sets %action_delay to clock + 2 when
 * it is in the past (skill_fletching/scripts/cut_logs.rs2), and a modal close one tick later drops the queued cut, so no
 * log is used. Repeated every 3 ticks, %action_delay stays within 2 ticks ahead of the clock. A rock click then rolls at
 * once or 1-2 ticks later (skill_mining/scripts/mining.rs2 mining_firstswing: a roll when %action_delay = map_clock),
 * before a rune pickaxe's first roll 3 ticks after its click.
 */
export function primeAction(tick: number, base: number): 'knife' | 'close' | 'idle' {
    const phase = (((tick - base) % 3) + 3) % 3;
    return phase === 0 ? 'knife' : phase === 1 ? 'close' : 'idle';
}

/**
 * True when a logged-out runite miner must log in now: the spotter record is fresh and a rock is up or due back within
 * SNIPE_LEAD_TICKS. The offline wait of a contested runite stage polls it each second, so a respawn that the spotter
 * sees is not missed while the miner waits on a longer timer.
 */
export function spotterWake(nowMs: number, path = RUNITE_SPOT_PATH): boolean {
    const spot = readRuniteSpot(nowMs, path);
    const next = spot ? nextSnipe(spot, nowMs) : null;
    return next !== null && next.dueTicks <= SNIPE_LEAD_TICKS;
}

/** The write time of the done file, or null when there is none. */
export function spotDoneMtime(path = SPOT_DONE_PATH): number | null {
    try { return statSync(path).mtimeMs; } catch { return null; }
}

/** True when a status row (core/src/practice-paths.ts readStatusRow) shows a rune axe in the pack, worn or in the bank. */
export function ownsRuneAxe(row: { inventory?: unknown; equipment?: unknown; bank?: unknown } | null | undefined): boolean {
    const has = (list: unknown) => Array.isArray(list) && list.some(i => (i as { id?: number } | null)?.id === SPOT_RUNE_AXE && ((i as { count?: number }).count ?? 1) > 0);
    return !!row && (has(row.inventory) || has(row.equipment) || has(row.bank));
}

/**
 * Why the spotter stops, or null to go on. A done file written before the spotter started belongs to a run that is
 * complete: the done file of IronKilt's rune axe stays on disk and must not end a later spotter at its first frame.
 */
export function spotterEnd(o: {
    startedAtMs: number;
    nowMs: number;
    endAtMs: number;
    doneMtimeMs: number | null;
    servedRow?: Parameters<typeof ownsRuneAxe>[0];
}): 'hours' | 'done' | 'axe' | null {
    if (o.nowMs >= o.endAtMs) return 'hours';
    if (o.doneMtimeMs !== null && o.doneMtimeMs >= o.startedAtMs) return 'done';
    if (ownsRuneAxe(o.servedRow)) return 'axe';
    return null;
}
