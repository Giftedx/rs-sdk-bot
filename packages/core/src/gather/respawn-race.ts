// The shared race for a contested respawn: a ground obj (grapes, eggs, quest spawns) or a loc (rocks, trees).
//
// Engine (vendor/rs-sdk/server/engine/src/engine/World.ts cycle): processClientsIn, processNpcs, processPlayers, ...,
// processZones, processInfo, processClientsOut. A static obj comes back in processZones (entity/Obj.ts turn calls
// World.addObj when its lifecycle tick reaches 0) and a loc reverts there (entity/Loc.ts turn calls World.revertLoc).
// So a thing that respawns in tick T is first in tick T's client update, and the earliest action on it is processed in
// T+1. That action must leave in the tick callback that delivers tick T's state. A take sent one tick later is
// processed in T+2, after any player that reacted at once; a tie in T+1 goes to the server's player order.
//
// A static obj's respawn is its ObjType respawnrate scaled by the player count (ObjOps.ts OBJ_TAKEITEM calls
// World.removeObj with respawnrate; World.ts scaleByPlayerCount: rate * (4000 - players) / 4000). All tiles of one item
// share that delay, so the tile taken first is due back first, even before the delay is measured.
import { waitUntil, type TickSource } from '../ticks';

export interface SpawnTile { x: number; z: number; level: number }

/**
 * One tile in a spot record. `depletedAtMs` is a depletion the watcher saw happen. `downSinceMs` is the first look at
 * a tile already empty, so it is back by `downSinceMs` plus one respawn at the latest.
 */
export interface SpotRock { x: number; z: number; up: boolean | null; depletedAtMs?: number; upAtMs?: number; downSinceMs?: number }
/** `by` names the spotter account that wrote the record; a worker that writes its own view leaves it out. */
export interface SpotRecord { at: number; tickMs: number; rocks: SpotRock[]; respawnTicks?: number; by?: string }

/** A measured respawn delay, or null outside the delays the server can give (1 to `maxTicks` ticks). */
export function measuredRespawn(depletedAtMs: number, upAtMs: number, tickMs: number, maxTicks: number): number | null {
    const ticks = Math.round((upAtMs - depletedAtMs) / tickMs);
    return ticks >= 1 && ticks <= maxTicks + 2 ? ticks : null;
}

export interface SpotterOptions<F> {
    tiles: readonly SpawnTile[];
    /** True for a thing up, false for one taken, null when its tile is not in view. */
    isUp: (frame: F, t: SpawnTile) => boolean | null;
    tickMs: number;
    /** The server's longest respawn delay: a longer gap is not a measurement. */
    maxRespawnTicks: number;
    respawnTicks?: number;
    /**
     * A watcher that logs out or looks away sees gaps. A change seen more than this many ticks after the last look at
     * the tile has an unknown time: it gives no depletion time and no measurement. Default: no gaps.
     */
    continuityTicks?: number;
    /** Records `downSinceMs` for a tile first seen empty, and drops a depletion time one respawn old. */
    trackUnknown?: boolean;
    /** The last record, so depletion times outlast a logout. */
    seed?: SpotRecord | null;
}

/** Tracks spawn tiles from one watcher's frames. A tile seen up and then empty gets its depletion time. */
export function respawnSpotter<F>(o: SpotterOptions<F>) {
    const tickMs = o.tickMs;
    const maxRespawn = o.maxRespawnTicks;
    const gapMs = (o.continuityTicks ?? Infinity) * tickMs;
    let respawn = o.respawnTicks ?? o.seed?.respawnTicks;
    const key = (r: { x: number; z: number }) => `${r.x},${r.z}`;
    const seeded = new Map((o.seed?.rocks ?? []).map(r => [key(r), r]));
    // A tile last seen up may have gone down unseen since: it counts as unknown until the next look.
    const rocks = new Map<string, SpotRock>(o.tiles.map(r => {
        const was = seeded.get(key(r));
        return [key(r), was && was.up === false ? { ...was, x: r.x, z: r.z } : { x: r.x, z: r.z, up: null }];
    }));
    const lastLook = new Map<string, number>();
    return {
        /** Returns the tiles whose state changed. */
        observe(frame: F, nowMs: number): SpotRock[] {
            const changed: SpotRock[] = [];
            const fullMs = (respawn ?? maxRespawn) * tickMs;
            for (const r of o.tiles) {
                const up = o.isUp(frame, r);
                if (up === null) continue;
                const k = key(r);
                const prev = rocks.get(k)!;
                const seen = lastLook.get(k);
                const steady = seen !== undefined && nowMs - seen <= gapMs;
                lastLook.set(k, nowMs);
                let next: SpotRock | null = null;
                if (prev.up !== up) {
                    next = { x: r.x, z: r.z, up };
                    if (up) {
                        next.upAtMs = nowMs;
                        const measured = steady && prev.depletedAtMs !== undefined ? measuredRespawn(prev.depletedAtMs, nowMs, tickMs, maxRespawn) : null;
                        if (measured !== null) respawn = measured;
                    } else if (prev.up === true && steady) next.depletedAtMs = nowMs;
                    else if (o.trackUnknown) next.downSinceMs = nowMs;
                } else if (!up && o.trackUnknown) {
                    // A down tile whose recorded time is a respawn old came back and went down again unseen. Under a
                    // steady watch nothing is unseen: the respawn is longer than the last measured one (the player
                    // count moves it), so the time stays and the next measurement corrects the delay.
                    const since = prev.depletedAtMs ?? prev.downSinceMs;
                    if (since === undefined || nowMs - since > (steady ? maxRespawn * tickMs : fullMs)) next = { x: r.x, z: r.z, up: false, downSinceMs: nowMs };
                }
                if (!next) continue;
                rocks.set(k, next);
                changed.push(next);
            }
            return changed;
        },
        snapshot(nowMs: number): SpotRecord {
            return { at: nowMs, tickMs, rocks: [...rocks.values()].map(r => ({ ...r })), ...(respawn !== undefined ? { respawnTicks: respawn } : {}) };
        },
    };
}

/**
 * The next tile to take and the ticks until it is up: 0 for a tile up now, else the respawn left of a tile with a known
 * depletion time. Null when no tile is up and no depletion time is known. A respawn more than `lateTicks` past that
 * the watcher did not see as up is stale.
 */
export function nextDue(spot: SpotRecord, nowMs: number, respawnTicks: number, lateTicks: number): { x: number; z: number; dueTicks: number } | null {
    const tickMs = spot.tickMs > 0 ? spot.tickMs : 1;
    let best: { x: number; z: number; dueTicks: number } | null = null;
    for (const r of spot.rocks) {
        let due: number | null = null;
        if (r.up === true) due = 0;
        else if (r.up === false && r.depletedAtMs !== undefined) {
            due = Math.ceil((r.depletedAtMs + (spot.respawnTicks ?? respawnTicks) * tickMs - nowMs) / tickMs);
        }
        if (due === null) continue;
        if (due < -lateTicks) continue;
        if (!best || due < best.dueTicks) best = { x: r.x, z: r.z, dueTicks: due };
    }
    return best;
}

/**
 * The latest tick that a tile first seen empty is back, for tiles with no depletion time (`downSinceMs` plus one
 * respawn). Null when no such tile is on record. A record with no tick length uses `fallbackTickMs`.
 */
export function respawnBound(spot: SpotRecord, nowMs: number, respawnTicks: number, fallbackTickMs = 1): { x: number; z: number; dueTicks: number } | null {
    const tickMs = spot.tickMs > 0 ? spot.tickMs : fallbackTickMs;
    let best: { x: number; z: number; dueTicks: number } | null = null;
    for (const r of spot.rocks) {
        if (r.up !== false || r.depletedAtMs !== undefined || r.downSinceMs === undefined) continue;
        const due = Math.ceil((r.downSinceMs + (spot.respawnTicks ?? respawnTicks) * tickMs - nowMs) / tickMs);
        if (!best || due < best.dueTicks) best = { x: r.x, z: r.z, dueTicks: due };
    }
    return best;
}

/**
 * The tile to wait for: the earlier of a timed respawn (nextDue) and the latest return of a tile first seen empty
 * (respawnBound). `known` is false for a bound. Null when the record has neither.
 */
export function dueTarget(spot: SpotRecord, nowMs: number, respawnTicks: number, lateTicks: number, fallbackTickMs = 1): { x: number; z: number; dueTicks: number; known: boolean } | null {
    const timed = spot.tickMs > 0 ? spot : { ...spot, tickMs: fallbackTickMs };
    const known = nextDue(timed, nowMs, respawnTicks, lateTicks);
    const bound = respawnBound(spot, nowMs, respawnTicks, fallbackTickMs);
    if (known && (!bound || known.dueTicks <= bound.dueTicks)) return { ...known, known: true };
    return bound ? { ...bound, known: false } : null;
}

/**
 * The empty tile due back soonest, to stand on while nothing is up. Every tile of one item or one rock type has the
 * same respawn delay, so the earliest depletion is the earliest respawn; a tile first seen empty ranks by that look,
 * the latest its depletion can be. Null when no tile is known empty.
 */
export function standTile(spot: SpotRecord, tiles: readonly SpawnTile[]): SpawnTile | null {
    let best: { t: SpawnTile; since: number } | null = null;
    for (const r of spot.rocks) {
        if (r.up !== false) continue;
        const since = r.depletedAtMs ?? r.downSinceMs;
        const t = tiles.find(x => x.x === r.x && x.z === r.z);
        if (since === undefined || !t) continue;
        if (!best || since < best.since) best = { t, since };
    }
    return best?.t ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ground objs
// ---------------------------------------------------------------------------------------------------------------------

/** The client lists ground items within 15 tiles (Chebyshev) on the player's level (StateCollector collectGroundItems). */
export const GROUND_VIEW_TILES = 15;
/** ObjType respawnrate is a 2-byte count; a longer gap is not a respawn measurement. */
export const OBJ_MAX_RESPAWN_TICKS = 65_535;

export interface GroundFrame {
    player?: { worldX: number; worldZ: number; level: number } | null;
    groundItems?: readonly { id: number; x: number; z: number }[];
}

/** Whether item `itemId` lies on a tile: null when the tile is outside the client's ground item view. */
export function objUp(itemId: number, view = GROUND_VIEW_TILES) {
    return (f: GroundFrame, t: SpawnTile): boolean | null => {
        const p = f.player;
        if (!p || p.level !== t.level || Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) > view) return null;
        return (f.groundItems ?? []).some(i => i.id === itemId && i.x === t.x && i.z === t.z);
    };
}

/** A tick-counted spotter for the spawn tiles of one item. `observe(frame, tick)` each tick. */
export function objSpotter(itemId: number, tiles: readonly SpawnTile[], respawnTicks?: number) {
    return respawnSpotter<GroundFrame>({
        tiles,
        isUp: objUp(itemId),
        tickMs: 1,
        maxRespawnTicks: OBJ_MAX_RESPAWN_TICKS,
        respawnTicks,
        continuityTicks: 1,
        trackUnknown: true,
    });
}
export type ObjSpotter = ReturnType<typeof objSpotter>;

// ---------------------------------------------------------------------------------------------------------------------
// The race
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Waits for the first state that shows a target and calls `send` inside that tick's callback, with no await between the
 * look and the send. `find` and `send` run in the tick listener: both must be synchronous. The current state is
 * checked first. Resolves null on timeout or stop.
 */
export async function raceTake<T>(
    s: TickSource,
    o: {
        find: (state: any) => T | null;
        /** Sends the take at once. False when it cannot go now (an open window, no direct channel). */
        send: (target: T, state: any) => boolean;
        timeoutTicks: number;
        stop?: () => boolean;
        /** Runs on each state before `find`: the spotter's look. */
        observe?: (state: any) => void;
        /** Runs on each state with no target: the step to the stand tile. */
        idle?: (state: any) => void;
    },
): Promise<{ target: T; tick: number; sent: boolean } | null> {
    let hit: { target: T; tick: number; sent: boolean } | null = null;
    await waitUntil(s, state => {
        o.observe?.(state);
        if (o.stop?.()) return true;
        const target = o.find(state);
        if (target === null) {
            o.idle?.(state);
            return false;
        }
        hit = { target, tick: s.tick(), sent: o.send(target, state) };
        return true;
    }, { timeoutTicks: o.timeoutTicks });
    return hit;
}

export interface RaceItem { id: number; x: number; z: number; distance?: number; reachable?: boolean }
export type ObjRaceResult<I extends RaceItem> =
    | { kind: 'timeout' }
    /** Up, but the race could not send (an open window, no direct channel): the caller takes it its own way. */
    | { kind: 'fallback'; item: I }
    | { kind: 'taken'; item: I; sentTick: number }
    /** Gone from the ground with no gain: another player took it first. */
    | { kind: 'lost'; item: I; sentTick: number }
    /** The action layer refused the take (the own-kill loot guard). */
    | { kind: 'refused'; item: I; reply: unknown }
    /** Still on the ground and not in the pack after the settle: no route. The caller takes it its own way. */
    | { kind: 'stuck'; item: I; sentTick: number };

export type RaceSession = TickSource & { direct?: (action: any) => Promise<unknown> | unknown };

/**
 * Takes a contested ground obj on the first state that shows it. While nothing is up and a spotter is given, the bot
 * steps onto the spawn tile due back soonest. The take leaves in the tick callback of the state that shows the item.
 */
export async function raceObjTake<I extends RaceItem>(
    s: RaceSession,
    o: {
        /** The ground items that count in a state, in any order: the race takes the nearest. */
        items: (state: any) => readonly I[];
        held: (state: any) => number;
        timeoutTicks: number;
        stop?: () => boolean;
        /** False holds the take for the caller: an open window, an item with no route. */
        sendable?: (item: I, state: any) => boolean;
        spotter?: ObjSpotter;
        tiles?: readonly SpawnTile[];
        /** Ticks to wait for the pack after the send, beyond the walk. Default 3. */
        settleTicks?: number;
    },
): Promise<ObjRaceResult<I>> {
    const pos = (state: any) => state?.player as { worldX: number; worldZ: number; level: number } | undefined;
    let before = 0;
    let reply: unknown;
    let stoodFor = '';
    const look = (state: any) => { if (state && o.spotter) o.spotter.observe(state, s.tick()); };
    const raced = await raceTake<I>(s, {
        observe: look,
        stop: o.stop,
        timeoutTicks: o.timeoutTicks,
        find: state => {
            const p = pos(state);
            const all = o.items(state);
            if (!all.length) return null;
            const d = (i: I) => i.distance ?? (p ? Math.max(Math.abs(p.worldX - i.x), Math.abs(p.worldZ - i.z)) : 0);
            return [...all].sort((a, b) => d(a) - d(b))[0]!;
        },
        send: (item, state) => {
            if (typeof s.direct !== 'function' || (o.sendable && !o.sendable(item, state))) return false;
            before = o.held(state);
            reply = s.direct({ type: 'pickupItem', x: item.x, z: item.z, itemId: item.id, reason: 'SDK' });
            return true;
        },
        idle: state => {
            if (!o.spotter || !o.tiles?.length || typeof s.direct !== 'function') return;
            const p = pos(state);
            const t = standTile(o.spotter.snapshot(s.tick()), o.tiles);
            if (!p || !t || t.level !== p.level || (p.worldX === t.x && p.worldZ === t.z)) return;
            const k = `${t.x},${t.z}`;
            if (stoodFor === k) return;
            stoodFor = k;
            void Promise.resolve(s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' })).catch(() => {});
        },
    });
    if (!raced) return { kind: 'timeout' };
    const item = raced.target;
    if (!raced.sent) return { kind: 'fallback', item };
    const r: any = await Promise.resolve(reply).catch(e => ({ success: false, message: String(e) }));
    if (r && r.success === false) return { kind: 'refused', item, reply: r };
    const p = pos(s.sdk.getState());
    const walk = p ? Math.max(Math.abs(p.worldX - item.x), Math.abs(p.worldZ - item.z)) : 0;
    const there = (state: any) => (state?.groundItems ?? []).some((i: RaceItem) => i.id === item.id && i.x === item.x && i.z === item.z);
    await waitUntil(s, state => { look(state); return o.held(state) > before || !there(state); }, { timeoutTicks: walk + (o.settleTicks ?? 3) });
    // The ground removal can publish a tick before the pack add.
    if (o.held(s.sdk.getState()) <= before && !there(s.sdk.getState())) await waitUntil(s, state => o.held(state) > before, { timeoutTicks: 2 });
    const now = s.sdk.getState();
    if (o.held(now) > before) return { kind: 'taken', item, sentTick: raced.tick };
    return there(now) ? { kind: 'stuck', item, sentTick: raced.tick } : { kind: 'lost', item, sentTick: raced.tick };
}
