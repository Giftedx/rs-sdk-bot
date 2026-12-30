// Contested NPC respawns. A dead NPC comes back on its spawn tile (engine World.addNpc sets x/z to startX/startZ) when
// its lifecycle timer ends in processNpcs. World.removeNpc starts that timer at the respawn rate scaled by the player
// count, so the spotter measures each spawn's delay from the tick the NPC left the view to the tick it came back, as
// rockSpotter (packages/workers/src/gather/runite-spot.ts) does for rocks. OpNpcHandler refuses a click on an NPC that
// is not on the player's client, so the first click any player can send is in the tick callback of the first state
// that shows the NPC. In single-way combat the first swing owns the NPC for 8 ticks
// (skill_combat/scripts/player/player_combat.rs2 player_in_combat_check, npc_combat.rs2 npc_retaliate): the bot
// stands beside the spawn due soonest and sends its attack inside that callback (strikeOnSight).
import { executionContext, executionWait } from '../../../../vendor/rs-sdk/sdk/execution-context';
import { clientStep } from '../../../core/src/reach';
import { isInputDelayed } from '../../../core/src/sustain';
import { watchTickStream } from '../../../core/src/tick-stream';
import { ENDED_WAIT_MS, onSessionEnd, waitTicks } from '../../../core/src/ticks';
import { findAttackOp } from './tick-combat';
import { isPrayerWrappedAttack, type CombatSession } from './types';

/** The longest respawn delay that counts as a measurement. */
export const NPC_RESPAWN_MAX_TICKS = 1000;
/** An NPC that leaves the view this close to the watcher died: the NPC view reaches 15 tiles, an NPC walks 1 a tick. */
export const NPC_DEATH_VIEW_TILES = 12;
/** Ticks after a predicted respawn that the spawn still counts as due. */
export const NPC_RESPAWN_LATE_TICKS = 5;

export interface SpotNpcView { index: number; id: number; x: number; z: number; tileX?: number; tileZ?: number; size?: number }
export interface NpcSpawn {
    index: number;
    id: number;
    size: number;
    up: boolean;
    /** The last tile seen. */
    at: { x: number; z: number };
    /** The tile the NPC came back on. Unknown until one respawn is seen. */
    spawn?: { x: number; z: number };
    /** The tick it left the view near the watcher, seen on consecutive ticks. */
    diedAt?: number;
    respawnTicks?: number;
}
export interface DueSpawn { index: number; spawn: { x: number; z: number }; size: number; dueTicks: number }

const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** Tracks the spawns of NPC types `ids` from one watcher's frames, one call to observe each tick. */
export function npcSpotter(o: { ids: ReadonlySet<number>; viewTiles?: number; maxRespawnTicks?: number }) {
    const view = o.viewTiles ?? NPC_DEATH_VIEW_TILES;
    const max = o.maxRespawnTicks ?? NPC_RESPAWN_MAX_TICKS;
    const spawns = new Map<number, NpcSpawn>();
    // The last delay measured for each NPC type: a spawn with no measurement of its own uses it.
    const byType = new Map<number, number>();
    let lastTick: number | undefined;
    return {
        observe(npcs: readonly SpotNpcView[], me: { x: number; z: number }, tick: number): void {
            if (tick === lastTick) return;
            const steady = lastTick !== undefined && tick - lastTick === 1;
            lastTick = tick;
            const seen = new Set<number>();
            for (const n of npcs) {
                if (!o.ids.has(n.id)) continue;
                seen.add(n.index);
                const at = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
                const prev = spawns.get(n.index);
                if (!prev || prev.id !== n.id) {
                    spawns.set(n.index, { index: n.index, id: n.id, size: n.size ?? 1, up: true, at });
                    continue;
                }
                if (!prev.up && prev.diedAt !== undefined && steady) {
                    prev.spawn = at;
                    const measured = tick - prev.diedAt;
                    if (measured >= 1 && measured <= max) {
                        prev.respawnTicks = measured;
                        byType.set(prev.id, measured);
                    }
                }
                prev.up = true;
                prev.at = at;
                prev.diedAt = undefined;
            }
            for (const sp of spawns.values()) {
                if (seen.has(sp.index)) continue;
                // A spawn tile out of the watcher's view, or a skipped tick, can hide a respawn: the death tick is lost.
                const watched = steady && cheb(sp.spawn ?? sp.at, me) <= view;
                if (sp.up) {
                    sp.up = false;
                    sp.diedAt = watched ? tick : undefined;
                } else if (!watched) sp.diedAt = undefined;
            }
        },
        /** The dead spawn with a known tile and delay that is back soonest, or null. `ok` refuses a spawn. */
        next(tick: number, ok?: (sp: DueSpawn) => boolean): DueSpawn | null {
            let best: DueSpawn | null = null;
            for (const sp of spawns.values()) {
                const respawn = sp.respawnTicks ?? byType.get(sp.id);
                if (sp.up || sp.diedAt === undefined || !sp.spawn || respawn === undefined) continue;
                const dueTicks = sp.diedAt + respawn - tick;
                if (dueTicks < -NPC_RESPAWN_LATE_TICKS) continue;
                const due = { index: sp.index, spawn: sp.spawn, size: sp.size, dueTicks };
                if ((!best || dueTicks < best.dueTicks) && ok?.(due) !== false) best = due;
            }
            return best;
        },
        get: (index: number): NpcSpawn | undefined => spawns.get(index),
    };
}
export type NpcSpotter = ReturnType<typeof npcSpotter>;

/** Observes every tick of a session for its whole life. Call dispose when the fight loop ends. */
export function watchNpcRespawns(s: Pick<CombatSession, 'tick' | 'sdk' | 'onTick'>, ids: ReadonlySet<number>) {
    const spotter = npcSpotter({ ids });
    const observe = () => {
        const st = s.sdk.getState();
        const p = st?.player;
        if (p) spotter.observe(st?.nearbyNpcs ?? [], { x: p.worldX, z: p.worldZ }, s.tick());
    };
    const off = typeof s.onTick === 'function' ? s.onTick(observe) : () => {};
    return { spotter, observe, dispose: off };
}

/**
 * The tile to wait on for a spawn: a side neighbour of its footprint (melee reach has no diagonal), the one nearest
 * the watcher and not in `skip` ("x,z" keys of tiles the walker could not reach). `step` (clientStep) refuses a
 * neighbour that a player cannot stand on or that a wall parts from the footprint: the walker can never arrive on it
 * (Wizards' Tower: 3107,3159 is a diagonal wall beside the spawn 3107,3158, 3111,3159 a table).
 */
export function respawnStand(
    due: DueSpawn | null,
    me: { x: number; z: number },
    skip: ReadonlySet<string> = new Set(),
    step?: ((from: { x: number; z: number }, to: { x: number; z: number }) => boolean | null) | null,
): { x: number; z: number } | undefined {
    if (!due) return undefined;
    const { x, z } = due.spawn, size = Math.max(1, due.size);
    const foot = (t: { x: number; z: number }) => ({ x: Math.min(Math.max(t.x, x), x + size - 1), z: Math.min(Math.max(t.z, z), z + size - 1) });
    return [{ x: x - 1, z }, { x: x + size, z }, { x, z: z - 1 }, { x, z: z + size }]
        .filter(t => !skip.has(`${t.x},${t.z}`) && step?.(t, foot(t)) !== false)
        .sort((a, b) => cheb(a, me) - cheb(b, me))[0];
}

/** Find a side from which the player can hit the footprint, whether occupied now or due to respawn. */
export function meleeStand(s: CombatSession, due: DueSpawn | null, skip: ReadonlySet<string>) {
    const p = s.sdk.getState()?.player;
    if (!p || !due) return undefined;
    const here = { x: p.worldX, z: p.worldZ, level: p.level ?? 0 };
    const step = clientStep(s.client, () => here);
    return respawnStand(due, here, skip, step && ((a, b) => step({ ...a, level: here.level }, { ...b, level: here.level })));
}

/** Ticks after which a walk that did not reach its tile marks that tile as failed. */
const STAND_WALK_TICKS = 8;

/**
 * The walk between two kills. The weapon is not ready for 3 to 4 ticks after the killing swing, and the server refuses an attack
 * click until the dying monster lets go, but it takes a walk. `toward` runs to the side of the next target. `toSpawn` runs to the
 * side of the spawn that is due soonest. Each gives true when the player stands there or is on the way.
 * Idea: github.com/UberMouse/rs-sdk (MIT), commits 8aa70493da and 6d9c29c413.
 */
export function killWalk(s: CombatSession, o: { spotter: NpcSpotter; inReach: (from: { x: number; z: number }, to: { x: number; z: number }) => boolean }) {
    const failed = new Set<string>();
    let sent: { key: string; at: number } | undefined;
    const go = (due: DueSpawn): boolean => {
        const p = s.sdk.getState()?.player;
        if (!p || typeof s.direct !== 'function') return false;
        const here = { x: p.worldX, z: p.worldZ }, { x, z } = due.spawn, far = due.size - 1;
        const dx = Math.max(x - here.x, here.x - x - far, 0), dz = Math.max(z - here.z, here.z - z - far, 0);
        if (dx + dz === 1) return true;
        const stand = meleeStand(s, due, failed);
        if (!stand) return false;
        const key = `${stand.x},${stand.z}`;
        if (cheb(stand, here) === 0) return true;
        if (sent?.key === key) {
            if (s.tick() - sent.at < STAND_WALK_TICKS) return true;
            failed.add(key);
            sent = undefined;
            return false;
        }
        if (isInputDelayed(s, s.tick()) || !o.inReach(here, stand)) return false;
        sent = { key, at: s.tick() };
        void Promise.resolve(s.direct({ type: 'walkTo', x: stand.x, z: stand.z, running: true, reason: 'SDK' })).catch(() => undefined);
        return true;
    };
    return {
        toward: (n: SpotNpcView): boolean => go({ index: n.index, spawn: { x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, size: n.size ?? 1, dueTicks: 0 }),
        toSpawn: (maxTicks = Infinity): boolean => {
            const p = s.sdk.getState()?.player;
            if (!p) return false;
            const here = { x: p.worldX, z: p.worldZ };
            const due = o.spotter.next(s.tick(), sp => {
                if (sp.dueTicks > maxTicks || cheb(sp.spawn, here) > NPC_DEATH_VIEW_TILES) return false;
                const stand = meleeStand(s, sp, failed);
                return !!stand && (cheb(stand, here) === 0 || o.inReach(here, stand));
            });
            return !!due && go(due);
        },
        /** A new fight or a trip: the same tile can be walked to again. */
        reset: () => { sent = undefined; },
    };
}

/** True when strikeOnSight can send the attack itself (attackNpcNonBlocking's direct path). */
export function canStrikeInTick(s: CombatSession): boolean {
    return typeof s.direct === 'function' && typeof s.onTick === 'function' && typeof s.tick === 'function'
        && !isPrayerWrappedAttack(s.bot?.attack)
        && !(s.sdk && Object.prototype.hasOwnProperty.call(s.sdk, 'sendInteractNpc'));
}

type StrikeNpc = { index: number; optionsWithIndex?: readonly { text: string; opIndex: number }[] };

/**
 * Waits up to `ticks` tick callbacks. In the first one whose state gives a target from `pick`, it sends the attack
 * inside that callback, with no await between the state and the packet, and resolves with the target. Null when no
 * target came, the input delay held every tick, or `stop` ended the wait.
 */
export function strikeOnSight<T extends StrikeNpc>(
    s: CombatSession,
    pick: (st: ReturnType<CombatSession['sdk']['getState']>) => T | undefined,
    o: { ticks: number; stop?: () => boolean },
): Promise<T | null> {
    if (executionContext.getStore()?.signal.aborted) return new Promise(() => {});
    return executionWait<T | null>((resolve, reject) => {
        let left = Math.max(1, o.ticks);
        let off = () => {}, offEnd = () => {}, timer: ReturnType<typeof setTimeout> | undefined;
        off = watchTickStream(s, () => {
            if (o.stop?.()) return resolve(null);
            if (!isInputDelayed(s)) {
                const npc = pick(s.sdk.getState());
                const optionIndex = npc ? findAttackOp(npc) : undefined;
                if (npc && optionIndex !== undefined) {
                    void Promise.resolve(s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex, reason: 'SDK' })).catch(() => undefined);
                    return resolve(npc);
                }
            }
            if (--left <= 0) resolve(null);
        }, reject);
        // As waitTicks: an ended session resolves on a timer, so a loop of strikes does not spin on resolved promises.
        offEnd = onSessionEnd(s, () => { timer = setTimeout(() => resolve(null), ENDED_WAIT_MS); });
        return () => { off(); offEnd(); clearTimeout(timer); };
    });
}

/**
 * One step of a fight loop that has no target: walk to the stand tile of the spawn due soonest (inside `leash` tiles
 * of the site), else wait one tick with the attack armed (strikeOnSight). Resolves with a target that the attack
 * already went out to, or null. With `strike` false (an admission that would bank first) the step only waits.
 */
export async function awaitRespawn<T extends StrikeNpc>(
    s: CombatSession,
    o: {
        spotter: NpcSpotter;
        failedStands: Set<string>;
        site: { x: number; z: number };
        leash?: number;
        step: (x: number, z: number) => Promise<boolean>;
        pick: (st: ReturnType<CombatSession['sdk']['getState']>) => T | undefined;
        strike: boolean;
        stop: () => boolean;
    },
): Promise<T | null> {
    const p = s.sdk.getState()?.player;
    const here = p ? { x: p.worldX, z: p.worldZ } : undefined;
    const stand = meleeStand(s, o.spotter.next(s.tick()), o.failedStands);
    if (here && stand && cheb(stand, o.site) <= (o.leash ?? 14) && cheb(stand, here) > 0) {
        if (!(await o.step(stand.x, stand.z))) o.failedStands.add(`${stand.x},${stand.z}`);
        return null;
    }
    if (!o.strike || !canStrikeInTick(s)) {
        await waitTicks(s, 1);
        return null;
    }
    return strikeOnSight(s, o.pick, { ticks: 1, stop: o.stop });
}
