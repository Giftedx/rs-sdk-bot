// Times the Heroes' Guild runite rocks from the public world feed (core/src/roster-feed.ts), with no account in the
// guild. The feed gives each online player's tile about once in FEED_STEP_MS. A miner waits beside one
// rock (DWELL_MS). When the other rock comes up, it runs there, and it leaves that rock when the ore is gone. So the end
// of a short stay at the other rock times that rock. A walk out of the basement says nothing: a miner also leaves with
// no ore. The rock is back after the respawn of mine.dbrow (2400), scaled by the players online (player_count.rs2 scale_by_playercount).
// The record is the one a spotter account writes (runite-spot.ts), so the runner's logged-out wait and the miner use it
// as they use a spotter's.
import { followWorldRoster, type RosterRow } from '../../../core/src/roster-feed';
import { respawnSpotter, type SpawnTile, type SpotRecord } from '../../../core/src/gather';
import { SPOT_HEARTBEAT_MS } from '../../../core/src/spot-hold';
import { LIVE_TICK_MS } from '../../../core/src/websocket-proxy';
import { HEROES_RUNITE_ROCKS } from './mining';
import { SPOT_RESPAWN_TICKS, readRuniteSpot, readSpotSeed, writeRuniteSpot } from './runite-spot';

/** The `by` of a record made from the feed. No account has this name: a name has 1 to 12 characters. */
export const FEED_SPOTTER = 'world-feed-spotter';
/** The longest time between two roster frames that show a move. */
export const FEED_STEP_MS = 4_000;
/** The feed counts as lost after this time with no roster. */
export const FEED_LOST_MS = 30_000;
/** A stay beside a rock at least this long is a wait. */
export const DWELL_MS = 30_000;
/** The longest run from one rock to the other. */
export const RUN_MS = 3 * FEED_STEP_MS;
/** The longest stay at the other rock that counts as a run for its ore. */
export const RUSH_MAX_MS = 90_000;
/** A depletion this many ticks before the rock is due is a move with no ore. */
export const EARLY_TICKS = 40;

/** The server's scaled respawn: rate * (4000 - players) / 4000, with at most 2000 players counted. */
export function scaledRespawn(players: number, base = SPOT_RESPAWN_TICKS): number {
    return Math.floor((base * (4000 - Math.min(Math.max(0, players), 2000))) / 4000);
}

const gap = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** Turns roster frames into the frames of the shared respawnSpotter. `ignore` holds our own accounts, in lower case. */
export function runiteFeedWatch(o: { ignore?: ReadonlySet<string>; seed?: SpotRecord | null; tickMs?: number } = {}) {
    const tickMs = o.tickMs ?? LIVE_TICK_MS;
    const rocks: readonly SpawnTile[] = HEROES_RUNITE_ROCKS;
    let respawnTicks = o.seed?.respawnTicks ?? SPOT_RESPAWN_TICKS, lastFrame = -Infinity;
    // A frame names the one rock that an exit shows mined, up on the tick before.
    const spotter = respawnSpotter<{ rock: SpawnTile; up: boolean }>({
        tiles: rocks, isUp: (f, t) => (f.rock === t ? f.up : null), tickMs, maxRespawnTicks: SPOT_RESPAWN_TICKS, seed: o.seed,
    });
    const minedAt = (rock: SpawnTile) => spotter.snapshot(0).rocks.find(r => r.x === rock.x && r.z === rock.z)?.depletedAtMs;
    /** The stay of each player beside a rock. `rush`: it came from a wait at the other rock. */
    const stood = new Map<string, { rock: SpawnTile; fromMs: number; atMs: number; rush: boolean }>();
    /** The last wait of each player, for a frame between the two rocks. */
    const waited = new Map<string, { rock: SpawnTile; atMs: number }>();
    return {
        /** Returns the rocks that this frame shows mined. */
        observe(rows: readonly RosterRow[], nowMs: number): SpawnTile[] {
            const steady = nowMs - lastFrame <= FEED_LOST_MS;
            lastFrame = nowMs;
            if (!steady) { stood.clear(); waited.clear(); }
            const mined: SpawnTile[] = [];
            const at = new Map(rows.map(r => [r[1].toLowerCase(), r] as const));
            const leave = (stay: { rock: SpawnTile; fromMs: number; atMs: number; rush: boolean }) => {
                const { rock, atMs } = stay, before = minedAt(rock);
                if (!stay.rush || atMs - stay.fromMs > RUSH_MAX_MS) return;
                if (before !== undefined && atMs < before + (respawnTicks - EARLY_TICKS) * tickMs) return;
                respawnTicks = scaledRespawn(rows.length);
                spotter.observe({ rock, up: true }, atMs - tickMs);
                spotter.observe({ rock, up: false }, atMs);
                mined.push(rock);
            };
            for (const name of [...stood.keys(), ...waited.keys()]) if (!at.has(name)) { stood.delete(name); waited.delete(name); }
            for (const [name, r] of at) {
                if (o.ignore?.has(name) || r[4] !== 0) continue;
                const rock = rocks.find(k => gap(k, { x: r[2], z: r[3] }) <= 1), was = stood.get(name);
                if (was && was.rock === rock) { was.atMs = nowMs; continue; }
                if (was) {
                    leave(was);
                    stood.delete(name);
                    if (was.atMs - was.fromMs >= DWELL_MS) waited.set(name, { rock: was.rock, atMs: was.atMs });
                    else waited.delete(name);
                }
                if (!rock) continue;
                const wait = waited.get(name);
                stood.set(name, { rock, fromMs: nowMs, atMs: nowMs, rush: !!wait && wait.rock !== rock && nowMs - wait.atMs <= RUN_MS });
            }
            return mined;
        },
        snapshot(nowMs: number): SpotRecord {
            return { ...spotter.snapshot(nowMs), respawnTicks, by: FEED_SPOTTER };
        },
        /** False when the last roster is older than FEED_LOST_MS. */
        live: (nowMs: number) => nowMs - lastFrame <= FEED_LOST_MS,
    };
}

/**
 * Follows the feed and keeps the spot record fresh until the returned function is called. A record that a spotter
 * account keeps fresh stays: it sees the rocks and not only the players.
 */
export function startRuniteFeed(o: { ignore?: ReadonlySet<string>; line?: (text: string) => void; path?: string; follow?: typeof followWorldRoster } = {}): () => void {
    const spotter = runiteFeedWatch({ ignore: o.ignore, seed: readSpotSeed(Date.now(), o.path) });
    const write = () => {
        const nowMs = Date.now(), by = readRuniteSpot(nowMs, o.path)?.by;
        if (spotter.live(nowMs) && (!by || by === FEED_SPOTTER)) writeRuniteSpot(spotter.snapshot(nowMs), o.path);
    };
    const accept = (rows: RosterRow[]) => {
        for (const r of spotter.observe(rows, Date.now())) {
            const { respawnTicks, rocks } = spotter.snapshot(0), at = rocks.find(k => k.x === r.x && k.z === r.z)!.depletedAtMs!;
            o.line?.(`RUNITE_FEED ${JSON.stringify({ rock: `${r.x},${r.z}`, minedAt: new Date(at).toISOString(), respawnTicks })}`);
            write();
        }
    };
    const follow = o.follow ?? followWorldRoster;
    let end = follow(accept);
    let lastDial = Date.now();
    const beat = setInterval(() => {
        const nowMs = Date.now();
        if (!spotter.live(nowMs) && nowMs - lastDial > FEED_LOST_MS) { end(); end = follow(accept); lastDial = nowMs; }
        write();
    }, SPOT_HEARTBEAT_MS);
    return () => { clearInterval(beat); end(); };
}
