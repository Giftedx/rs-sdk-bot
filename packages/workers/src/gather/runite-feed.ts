// Times the Heroes' Guild runite rocks from the public world feed (core/src/roster-feed.ts), with no account in the
// guild. The feed gives each online player's tile about once in FEED_STEP_MS. A miner waits beside a rock and, with the
// ore in its pack, leaves the basement for a bank. It can look at the other rock on the way out, so the exit times the
// rock where it waited (DWELL_MS), at the time that it left that rock. The rock is back after the respawn of mine.dbrow (2400), scaled by the players online (player_count.rs2 scale_by_playercount).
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
/** A player farther than this from both rocks has left them. */
export const ROCK_AREA_TILES = 6;
/** A stay beside a rock at least this long is a wait for its ore. A shorter one is a look. */
export const DWELL_MS = 30_000;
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
    /** The stay of each player in the area beside a rock, and the last long one before it. */
    type Stay = { rock: SpawnTile; fromMs: number; atMs: number };
    const stood = new Map<string, Stay & { waited?: Stay }>();
    return {
        /** Returns the rocks that this frame shows mined. */
        observe(rows: readonly RosterRow[], nowMs: number): SpawnTile[] {
            const steady = nowMs - lastFrame <= FEED_LOST_MS;
            lastFrame = nowMs;
            if (!steady) stood.clear();
            const mined: SpawnTile[] = [];
            const at = new Map(rows.map(r => [r[1].toLowerCase(), r] as const));
            for (const [name, r] of at) {
                if (o.ignore?.has(name) || r[4] !== 0) continue;
                const rock = rocks.find(k => gap(k, { x: r[2], z: r[3] }) <= 1);
                const was = stood.get(name);
                if (!rock) continue;
                if (was?.rock === rock) was.atMs = nowMs;
                else stood.set(name, { rock, fromMs: nowMs, atMs: nowMs, waited: was && was.atMs - was.fromMs >= DWELL_MS ? was : was?.waited });
            }
            for (const [name, last] of stood) {
                const r = at.get(name);
                // A logout beside the rock says nothing about the ore.
                if (!r) { stood.delete(name); continue; }
                if (rocks.some(k => gap(k, { x: r[2], z: r[3] }) <= ROCK_AREA_TILES)) continue;
                stood.delete(name);
                const { rock, atMs } = last.atMs - last.fromMs >= DWELL_MS ? last : last.waited ?? last, before = minedAt(rock);
                if (before !== undefined && atMs < before + (respawnTicks - EARLY_TICKS) * tickMs) continue;
                respawnTicks = scaledRespawn(rows.length);
                spotter.observe({ rock, up: true }, atMs - tickMs);
                spotter.observe({ rock, up: false }, atMs);
                mined.push(rock);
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
