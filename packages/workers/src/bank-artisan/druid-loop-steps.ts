// Pure decisions of the chaos druid fight loop (herblore-druids.ts runFastDruidRoomLoop) and the Edgeville trip.
import { pickLockAnswer, type PickLockOutcome } from '../../../core/src/game-messages';
export type { PickLockOutcome };

// The refusal steps are shared: packages/core/src/attack-refusal.ts.
export {
    COMBAT_WINDOW_TICKS,
    attackRefusalStep as druidRefusalStep,
    classifyAttackRefusal as classifyDruidRefusal,
    attackMessageCursor as messageCursor,
    type AttackRefusal as DruidRefusal,
    type AttackRefusalStep as DruidRefusalStep,
} from '../../../core/src/attack-refusal';

/**
 * True when a new target input of `kind` in tick `now` would share the tick with another target input. The server keeps
 * one target a tick: an OpObj next to an OpNpc drops one of them, and the live runner aborts on repeats
 * (SAME_TICK_CONFLICT). `postDelayInTick` is sustain.ts postDelayActionInTick or postDelayActionPending.
 */
export function targetInputClash(
    kind: 'pickup' | 'attack',
    now: number,
    o: { npcInputTick?: number; pickupTick?: number; guardAttackTick?: number; postDelayInTick?: boolean },
): boolean {
    if (kind === 'pickup') return o.npcInputTick === now || o.guardAttackTick === now || !!o.postDelayInTick;
    return o.pickupTick === now;
}

// Pick Lock on a locked door (skill_thieving locked_door.rs2 pick_locked_door) answers in the tick the server runs the
// op, with no delay: a failure ("You fail to pick the lock.") or a trap returns at once, and a success walks the
// account through. The Ardougne druid tower door (loc_2554, locked_door.dbrow) succeeds on stat_random(thieving, 8,
// 75): about 1 try in 5 at Thieving 60, so a fixed wait per try costs most of the door's ticks.

// Ticks the Ardougne tower door gets for its Pick Lock tries before the trip fails.
export const ARDY_PICK_LOCK_TICKS = 80;

/**
 * The answer to a Pick Lock sent after message cursor `after` (observationId, else tick): 'failed' to try again now
 * (a failed pick or a trap), 'blocked' when no try can work (Thieving level or tool missing), null while no answer.
 */
export function pickLockOutcome(messages: readonly { text?: string; observationId?: number; tick?: number }[], after: number): PickLockOutcome {
    return pickLockAnswer(messages.filter(m => (m.observationId ?? m.tick ?? -Infinity) > after));
}

// Red spiders' eggs lie 3 to 14 tiles north of the Edgeville druid room bounds (herblore-druids.ts
// EDGEVILLE_EGG_SPAWNS). A druid trip picks an egg up to this many tiles away while it wants eggs.
export const DRUID_TRIP_EGG_DISTANCE = 16;
// With no free druid to fight, the trip walks to any egg in view.
export const DRUID_TRIP_EGG_IDLE_DISTANCE = 24;

/**
 * True when the eggs a plan wants come from an Edgeville druid trip, not from a separate egg trip. A druid trip that got
 * no egg sends the next egg want to the separate trip.
 */
export function eggsInDruidTrip(o: { method: string; site: string | undefined; lastTripEggs?: number }): boolean {
    return o.method === 'eggs' && o.site === 'edgeville' && (o.lastTripEggs === undefined || o.lastTripEggs > 0);
}

/** The largest egg distance the druid loop walks to now. */
export function druidTripEggDistance(o: { eggsHeld: number; eggWant: number; freeDruid: boolean }): number {
    if (o.eggsHeld >= o.eggWant) return -1;
    return o.freeDruid ? DRUID_TRIP_EGG_DISTANCE : DRUID_TRIP_EGG_IDLE_DISTANCE;
}

// The tile just north of the Edgeville dungeon Wilderness gate (survivability.ts EDGE_GATE_Z 9917): Wilderness level 0
// (herblore-druids.ts druidWildLevel), the end of the gate step of the route in.
export const EDGEVILLE_GATE_NORTH = { x: 3131, z: 9919, level: 0 } as const;
// Ticks one-site mode waits at the gate for a player who can attack at the druids to go.
export const EDGEVILLE_REENTRY_WAIT_TICKS = 300;

/**
 * At the gate on the way in: enter when no player in view could attack the account at the druids, else wait (one
 * site) or go (a site list moves to another site). After EDGEVILLE_REENTRY_WAIT_TICKS the trip ends.
 */
export function edgevilleReentryStep(o: { threat: boolean; waited: number; siteList: boolean }): 'enter' | 'wait' | 'leave' {
    if (!o.threat) return 'enter';
    if (o.siteList || o.waited >= EDGEVILLE_REENTRY_WAIT_TICKS) return 'leave';
    return 'wait';
}
