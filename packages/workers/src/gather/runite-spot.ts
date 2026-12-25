// A spotter account stands at the Heroes' Guild runite rocks and records the wall time each rock goes from up to mined
// out. A rock respawns rock_respawnrate (mine.dbrow runite_rock_table, 2400) scaled by the player count after that
// (general/scripts/player_count.rs2 scale_by_playercount: base * (4000 - players) / 4000), so the spotter measures the
// delay from each depletion it sees to the next respawn and the record carries the last one. The miner
// (scripts/route/rune-axe.ts) reads the record, waits logged out until just before the next respawn, logs in beside
// that rock and mines on the respawn tick. A lost race moves it to the next rock due back. Live IronKilt plan-40 found
// both rocks camped by five players. The spotter ends when the account it serves owns a rune axe (spotterEnd).
import { mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { LIVE_TICK_MS } from '../../../core/src/websocket-proxy';
import {
    dueTarget,
    measuredRespawn as measuredRespawnTicks,
    nextDue,
    respawnBound as boundDue,
    respawnSpotter,
    type SpotRecord,
    type SpotRock,
} from '../../../core/src/gather';
import {
    SPOT_FRESH_MS as SITE_SPOT_FRESH_MS,
    SPOT_LOGIN_LEAD_TICKS,
    SPOT_SITES,
    readSpotRecord,
    spotDonePath,
    spotLateTicks,
    spotSitePath,
    type SpotSiteKey,
} from '../../../core/src/spot-hold';
import type { KnifeAction } from './knife-reset';
import { HEROES_RUNITE_ROCKS, RUNITE_ROCK_IDS, type RuniteRockLoc } from './mining';

export const RUNITE_SPOT_PATH = spotSitePath('heroes-runite');
/** The spotter that writes RUNITE_SPOT_PATH. */
export const RUNITE_SPOTTER_SCRIPT = 'scripts/route/runite-spotter.ts';
/** A file that ends the spotter. Only a file written after the spotter started ends it (spotterEnd). */
export const SPOT_DONE_PATH = spotDonePath('heroes-runite');
/** The rune axe: the spotter ends when the account it serves holds, wears or banks one. */
export const SPOT_RUNE_AXE = 1359;
/** How often the spotter reads the done file and the served account's status row. */
export const SPOT_END_CHECK_MS = 5_000;
/** The server's runite respawn delay (mine.dbrow runite_rock_table rock_respawnrate). */
export const SPOT_RESPAWN_TICKS: number = SPOT_SITES['heroes-runite'].respawnTicks;
/** A record older than this means the spotter is gone. */
export const SPOT_FRESH_MS = SITE_SPOT_FRESH_MS;
/** Ticks before a respawn that the miner's logged-out wait ends: covers the login and the step to the rock. */
export const SNIPE_LEAD_TICKS = SPOT_LOGIN_LEAD_TICKS;
/** The longest online wait for a respawn the spotter timed. */
export const SNIPE_ONLINE_MAX_TICKS = 40;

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
    return readSpotRecord(path, nowMs, freshMs);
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
    return nextDue(spot.tickMs > 0 ? spot : { ...spot, tickMs: LIVE_TICK_MS }, nowMs, respawnTicks, spotLateTicks(respawnTicks));
}

/**
 * The latest tick that a rock first seen mined out is back, for rocks with no depletion time (`downSinceMs` plus one
 * respawn). Null when no such rock is on record.
 */
export function respawnBound(spot: RuniteSpot, nowMs: number, respawnTicks = SPOT_RESPAWN_TICKS): { x: number; z: number; dueTicks: number } | null {
    return boundDue(spot, nowMs, respawnTicks, LIVE_TICK_MS);
}

/**
 * The rock the miner waits for: the earlier of a timed respawn (nextSnipe) and the latest return of a rock first seen
 * down (respawnBound). The bound rock is back by its due tick, so it ends the wait when no rock is timed. `known` is
 * false for a bound. Null when the record has neither.
 */
export function snipeTarget(spot: RuniteSpot, nowMs: number, respawnTicks = SPOT_RESPAWN_TICKS): { x: number; z: number; dueTicks: number; known: boolean } | null {
    return dueTarget(spot, nowMs, respawnTicks, spotLateTicks(respawnTicks), LIVE_TICK_MS);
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
 * Sends the priming step of this tick (primeAction) and returns it. The close goes out on its tick with no look at the
 * client: "Make 1" shuts the menu itself, so no dialog is open then, but the queued cut still runs a tick later and uses
 * the log. A CLOSE_MODAL with nothing open clears that queue (engine Player.ts closeModal).
 */
export async function sendPrime(
    send: (action: KnifeAction & { reason: string }) => Promise<unknown>,
    tick: number,
    base: number,
    cut: readonly KnifeAction[] | undefined,
): Promise<ReturnType<typeof primeAction>> {
    const act = primeAction(tick, base);
    if (act === 'knife') {
        if (!cut) return 'idle';
        await Promise.all(cut.map(c => send({ ...c, reason: 'SDK' })));
    } else if (act === 'close') await send({ type: 'closeModal', reason: 'SDK' });
    return act;
}

/**
 * True when a logged-out runite miner must log in now: the spotter record is fresh and a rock is up or due back within
 * SNIPE_LEAD_TICKS. The offline wait of a contested runite stage polls it each second, so a respawn that the spotter
 * sees is not missed while the miner waits on a longer timer. `earlyMs` asks for the same that much earlier.
 */
export function spotterWake(nowMs: number, path = RUNITE_SPOT_PATH, earlyMs = 0): boolean {
    const spot = readRuniteSpot(nowMs, path);
    const next = spot ? nextSnipe(spot, nowMs) : null;
    return next !== null && next.dueTicks <= SNIPE_LEAD_TICKS + Math.ceil(earlyMs / spot!.tickMs);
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
    servedRow?: SiteRow;
    /** The site of the spotter: its served-done check (SITE_WATCH). Default: heroes-runite, the rune axe. */
    site?: SpotSiteKey;
}): 'hours' | 'done' | 'axe' | 'quest' | null {
    if (o.nowMs >= o.endAtMs) return 'hours';
    if (o.doneMtimeMs !== null && o.doneMtimeMs >= o.startedAtMs) return 'done';
    const watch = SITE_WATCH[o.site ?? 'heroes-runite'];
    if (watch.servedDone(o.servedRow)) return watch.servedDoneText;
    return null;
}

// The 7 Shilo gem rock tiles (m44_46.jm2 loc 2111). A mined one turns into rocks2 (rocks.loc next_loc_stage_mining).
export const SHILO_GEM_TILES = [[2820, 2998], [2821, 2998], [2821, 3000], [2823, 2999], [2823, 3002], [2825, 3001], [2825, 3003]] as const;
export const SHILO_GEM_SPOT_ROCKS = SHILO_GEM_TILES.map(([x, z]) => ({ x, z, level: 0 }));
export const SHILO_GEM_ROCK_ID = 2111;

/** True for a gem rock up, false for rocks2 (mined), null when the tile is not in view. */
export function shiloGemUp(locs: readonly { id: number; x: number; z: number; level: number; optionsWithIndex: readonly { text: string }[] }[], r: { x: number; z: number; level: number }): boolean | null {
    const here = locs.filter(l => l.x === r.x && l.z === r.z && (l.level ?? 0) === r.level);
    if (!here.length) return null;
    return here.some(l => l.id === SHILO_GEM_ROCK_ID && (l.optionsWithIndex ?? []).some(o => /^mine$/i.test(o.text)));
}

/** True when a status row lists `quest` complete. */
export function questDone(row: { quests?: unknown } | null | undefined, quest: string): boolean {
    return !!row && Array.isArray(row.quests) && row.quests.some(q => (q as { name?: string; state?: string } | null)?.name === quest && (q as { state?: string }).state === 'complete');
}

type SiteRow = { inventory?: unknown; equipment?: unknown; bank?: unknown; quests?: unknown } | null | undefined;

/**
 * What the spotter (scripts/route/runite-spotter.ts SITE=<site>) watches at each site: the tile it stands on, in view
 * of every unit; the unit tiles and how a frame shows one up; and when the account it serves needs it no more.
 */
export const SITE_WATCH: Record<SpotSiteKey, {
    stand: { x: number; z: number; level: number };
    rocks: readonly { x: number; z: number; level: number }[];
    isUp: (locs: readonly RuniteRockLoc[], r: { x: number; z: number; level: number }) => boolean | null;
    servedDone: (row: SiteRow) => boolean;
    servedDoneText: 'axe' | 'quest';
    /** The worker script of a plan row step that needs the site (scripts/ironman-live-run/plan-stages.ts PLAN_ROWS). */
    stepScript: string;
}> = {
    // A tile in view of both rocks that blocks neither stand tile (SNIPE_STANDS).
    'heroes-runite': { stand: { x: 2939, z: 9886, level: 0 }, rocks: HEROES_RUNITE_ROCKS, isUp: rockUp, servedDone: ownsRuneAxe, servedDoneText: 'axe', stepScript: 'scripts/route/rune-axe.ts' },
    // The middle of the rocks: every rock is within 3 tiles (scripts/route/crest-prep.ts walks the miner to it too).
    'shilo-gems': { stand: { x: 2823, z: 3001, level: 0 }, rocks: SHILO_GEM_SPOT_ROCKS, isUp: shiloGemUp, servedDone: row => questDone(row, 'Family Crest'), servedDoneText: 'quest', stepScript: 'scripts/route/crest-prep.ts' },
};

/** One row of the planned order: its name and the text of each step. */
export type OrderRow = { readonly row: string; readonly steps: readonly string[] };

/** The spot site that a step needs, or null: the step runs the site's worker script. */
export function siteOfStep(step: string): SpotSiteKey | null {
    const script = step.trim().split(/\s+/)[0] ?? '';
    for (const [site, watch] of Object.entries(SITE_WATCH) as [SpotSiteKey, (typeof SITE_WATCH)[SpotSiteKey]][]) {
        if (script === watch.stepScript) return site;
    }
    return null;
}

/**
 * The next site that the served account needs: the first row at or after its current row in the planned order that runs
 * a site's worker, `rowsAway` rows ahead, when that is within `ahead` rows. Null when no such row is near, or when the
 * current row is not in the order: the spotter then waits logged out and does not guess. `only` limits it to one site.
 */
export function nextSpotStop(order: readonly OrderRow[], currentRow: string | null, ahead: number, only?: SpotSiteKey): { site: SpotSiteKey; row: string; rowsAway: number } | null {
    if (!currentRow) return null;
    const at = order.findIndex(r => r.row === currentRow);
    if (at < 0) return null;
    for (let i = at; i < order.length && i - at <= ahead; i++) {
        for (const step of order[i]!.steps) {
            const site = siteOfStep(step);
            if (site && (!only || site === only)) return { site, row: order[i]!.row, rowsAway: i - at };
        }
    }
    return null;
}

/**
 * The stop of a spotter for one site, whose served account still needs it: the site's row within `ahead` rows, or one
 * that the account is past. The runner plays other rows first while other players hold the rocks (contested-defer.ts),
 * so a passed row is not a done one.
 */
export function siteStop(order: readonly OrderRow[], currentRow: string | null, ahead: number, site: SpotSiteKey): { site: SpotSiteKey; row: string; rowsAway: number } | null {
    const next = nextSpotStop(order, currentRow, ahead, site);
    if (next) return next;
    const at = order.findIndex(r => r.steps.some(step => siteOfStep(step) === site));
    const row = order[at]?.row;
    return row !== undefined && rowPassed(order, currentRow, row) ? { site, row, rowsAway: at - order.findIndex(r => r.row === currentRow) } : null;
}

/** True when the served account's current row is after `stopRow` in the order: the site's row is behind it. */
export function rowPassed(order: readonly OrderRow[], currentRow: string | null, stopRow: string): boolean {
    if (!currentRow) return false;
    const at = order.findIndex(r => r.row === currentRow);
    const stop = order.findIndex(r => r.row === stopRow);
    return at >= 0 && stop >= 0 && at > stop;
}
