// A spotter account stands at the Heroes' Guild runite rocks and records the wall time each rock goes from up to mined
// out. A rock respawns rock_respawnrate (mine.dbrow runite_rock_table, 2400) scaled by the player count after that
// (general/scripts/player_count.rs2 scale_by_playercount: base * (4000 - players) / 4000), so the spotter measures the
// delay from each depletion it sees to the next respawn and the record carries the last one. The miner
// (scripts/route/rune-axe.ts) reads the record, waits logged out until just before the next respawn, logs in beside
// that rock and mines on the respawn tick. A lost race moves it to the next rock due back. Live IronKilt plan-40 found
// both rocks camped by five players.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { liveRoot } from '../../../core/src/practice-paths';
import { LIVE_TICK_MS } from '../../../core/src/websocket-proxy';
import { HEROES_RUNITE_ROCKS, RUNITE_ROCK_IDS, type RuniteRockLoc } from './mining';

export const RUNITE_SPOT_PATH = join(liveRoot(), 'runite-spot.json');
/** The spotter that writes RUNITE_SPOT_PATH. */
export const RUNITE_SPOTTER_SCRIPT = 'scripts/route/runite-spotter.ts';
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

export interface SpotRock { x: number; z: number; up: boolean | null; depletedAtMs?: number; upAtMs?: number }
export interface RuniteSpot { at: number; tickMs: number; rocks: SpotRock[]; respawnTicks?: number }

/** A measured respawn delay, or null outside the delays the server can give (1 to SPOT_RESPAWN_TICKS ticks). */
export function measuredRespawn(depletedAtMs: number, upAtMs: number, tickMs: number): number | null {
    const ticks = Math.round((upAtMs - depletedAtMs) / tickMs);
    return ticks >= 1 && ticks <= SPOT_RESPAWN_TICKS + 2 ? ticks : null;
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

/** Tracks the rocks from one spotter's frames. A rock seen up and then mined out gets its depletion time. */
export function runiteSpotter(tickMs = LIVE_TICK_MS, respawnTicks?: number) {
    let respawn = respawnTicks;
    const rocks = new Map<string, SpotRock>(HEROES_RUNITE_ROCKS.map(r => [`${r.x},${r.z}`, { x: r.x, z: r.z, up: null }]));
    return {
        /** Returns the rocks whose state changed. */
        observe(locs: readonly RuniteRockLoc[], nowMs: number): SpotRock[] {
            const changed: SpotRock[] = [];
            for (const r of HEROES_RUNITE_ROCKS) {
                const up = rockUp(locs, r);
                if (up === null) continue;
                const prev = rocks.get(`${r.x},${r.z}`)!;
                if (prev.up === up) continue;
                const next: SpotRock = { x: r.x, z: r.z, up };
                if (up) {
                    next.upAtMs = nowMs;
                    const measured = prev.depletedAtMs !== undefined ? measuredRespawn(prev.depletedAtMs, nowMs, tickMs) : null;
                    if (measured !== null) respawn = measured;
                } else if (prev.up === true) next.depletedAtMs = nowMs;
                rocks.set(`${r.x},${r.z}`, next);
                changed.push(next);
            }
            return changed;
        },
        snapshot(nowMs: number): RuniteSpot {
            return { at: nowMs, tickMs, rocks: [...rocks.values()].map(r => ({ ...r })), ...(respawn !== undefined ? { respawnTicks: respawn } : {}) };
        },
    };
}

export function writeRuniteSpot(spot: RuniteSpot, path = RUNITE_SPOT_PATH): void {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(spot));
    renameSync(tmp, path);
}

/** The spotter's record, or null when it is missing or older than SPOT_FRESH_MS. */
export function readRuniteSpot(nowMs: number, path = RUNITE_SPOT_PATH): RuniteSpot | null {
    if (!existsSync(path)) return null;
    try {
        const spot = JSON.parse(readFileSync(path, 'utf8')) as RuniteSpot;
        if (!Number.isFinite(spot.at) || nowMs - spot.at > SPOT_FRESH_MS || !Array.isArray(spot.rocks)) return null;
        return spot;
    } catch {
        return null;
    }
}

/**
 * The next rock to mine and the ticks until it is up: 0 for a rock up now, else the respawn left of a rock with a
 * known depletion time. Null when no rock is up and no depletion time is known.
 */
export function nextSnipe(spot: RuniteSpot, nowMs: number): { x: number; z: number; dueTicks: number } | null {
    const tickMs = spot.tickMs > 0 ? spot.tickMs : LIVE_TICK_MS;
    let best: { x: number; z: number; dueTicks: number } | null = null;
    for (const r of spot.rocks) {
        let due: number | null = null;
        if (r.up === true) due = 0;
        else if (r.up === false && r.depletedAtMs !== undefined) {
            due = Math.ceil((r.depletedAtMs + (spot.respawnTicks ?? SPOT_RESPAWN_TICKS) * tickMs - nowMs) / tickMs);
        }
        if (due === null) continue;
        // A respawn far in the past that the spotter did not see as up is stale.
        if (due < -SNIPE_LATE_TICKS) continue;
        if (!best || due < best.dueTicks) best = { x: r.x, z: r.z, dueTicks: due };
    }
    return best;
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
