import { describe, expect, test } from 'bun:test';
import {
    COMBAT_WINDOW_TICKS,
    DRUID_TRIP_EGG_DISTANCE,
    DRUID_TRIP_EGG_IDLE_DISTANCE,
    EDGEVILLE_GATE_NORTH,
    EDGEVILLE_REENTRY_WAIT_TICKS,
    classifyDruidRefusal,
    druidRefusalStep,
    druidTripEggDistance,
    edgevilleReentryStep,
    eggsInDruidTrip,
    targetInputClash,
    ARDY_PICK_LOCK_TICKS,
    messageCursor,
    pickLockOutcome,
} from '../src/bank-artisan/druid-loop-steps';
import { DRUID_SITE_BOUNDS } from '../src/bank-artisan/druid-site-contest';
import { EDGEVILLE_DRUID_SPOT, EDGEVILLE_EGG_SPAWNS, druidWildLevel, edgevilleDruidThreat } from '../src/bank-artisan/herblore-druids';

describe('druid refusals', () => {
    test('the engine messages map to their cause', () => {
        expect(classifyDruidRefusal("I'm already under attack!")).toBe('under-attack');
        expect(classifyDruidRefusal("I'm already under attack")).toBe('under-attack');
        expect(classifyDruidRefusal('Someone else is fighting that.')).toBe('contested');
        expect(classifyDruidRefusal("I can't reach that!")).toBe('unreachable');
        expect(classifyDruidRefusal('You pick some herbs.')).toBeNull();
        expect(classifyDruidRefusal(undefined)).toBeNull();
    });

    test('a contested or unreachable druid is skipped for the combat window', () => {
        expect(druidRefusalStep('contested', { stateTick: 100, lastDamageTick: 99 })).toEqual({ kind: 'block', ticks: COMBAT_WINDOW_TICKS });
        expect(druidRefusalStep('unreachable', { attackerIndex: 5, stateTick: 100, lastDamageTick: 99 })).toEqual({ kind: 'block', ticks: 8 });
    });

    test('under attack: fight the NPC that hit the account, and keep the clicked druid free', () => {
        expect(druidRefusalStep('under-attack', { attackerIndex: 12, stateTick: 100, lastDamageTick: 98 })).toEqual({ kind: 'fight-attacker', npcIndex: 12 });
    });

    test('under attack with no attacker in view (a druid just killed): wait out the rest of the window', () => {
        expect(druidRefusalStep('under-attack', { stateTick: 100, lastDamageTick: 97 })).toEqual({ kind: 'wait', ticks: 5 });
        expect(druidRefusalStep('under-attack', { stateTick: 100, lastDamageTick: 100 })).toEqual({ kind: 'wait', ticks: 8 });
        // A stale or unknown hit tick waits one tick, never zero and never past the window.
        expect(druidRefusalStep('under-attack', { stateTick: 100, lastDamageTick: 80 })).toEqual({ kind: 'wait', ticks: 1 });
        expect(druidRefusalStep('under-attack', { stateTick: 100, lastDamageTick: -1 })).toEqual({ kind: 'wait', ticks: 1 });
        expect(druidRefusalStep('under-attack', { stateTick: 100, lastDamageTick: 120 })).toEqual({ kind: 'wait', ticks: 8 });
    });
});

describe('one target input a tick', () => {
    test('a pickup waits in a tick that has an OpNpc of the loop, the prayer guard or a scheduled re-attack', () => {
        expect(targetInputClash('pickup', 50, { npcInputTick: 50 })).toBe(true);
        expect(targetInputClash('pickup', 50, { guardAttackTick: 50 })).toBe(true);
        expect(targetInputClash('pickup', 50, { postDelayInTick: true })).toBe(true);
        expect(targetInputClash('pickup', 50, { npcInputTick: 49, guardAttackTick: 48, postDelayInTick: false })).toBe(false);
        expect(targetInputClash('pickup', 50, {})).toBe(false);
    });

    test('an attack waits in the tick of the loop\'s own pickup', () => {
        expect(targetInputClash('attack', 50, { pickupTick: 50 })).toBe(true);
        expect(targetInputClash('attack', 51, { pickupTick: 50 })).toBe(false);
        // The guard's own attack is not a clash for another attack: the later one only retargets.
        expect(targetInputClash('attack', 50, { guardAttackTick: 50 })).toBe(false);
    });
});

describe('Edgeville red spiders\' eggs in the druid trip', () => {
    test('the egg spawns lie north of the druid bounds, inside the idle reach of the trip spot', () => {
        const b = DRUID_SITE_BOUNDS.edgeville;
        for (const e of EDGEVILLE_EGG_SPAWNS) {
            expect(e.z).toBeGreaterThan(b.maxZ);
            expect(Math.max(Math.abs(e.x - EDGEVILLE_DRUID_SPOT.x), Math.abs(e.z - EDGEVILLE_DRUID_SPOT.z))).toBeLessThanOrEqual(DRUID_TRIP_EGG_IDLE_DISTANCE);
        }
        // The near patch is in reach while druids are free.
        const near = EDGEVILLE_EGG_SPAWNS.filter(e => Math.max(Math.abs(e.x - EDGEVILLE_DRUID_SPOT.x), Math.abs(e.z - EDGEVILLE_DRUID_SPOT.z)) <= DRUID_TRIP_EGG_DISTANCE);
        expect(near.length).toBe(3);
    });

    test('eggs come from the druid trip at Edgeville, until a trip gets none', () => {
        expect(eggsInDruidTrip({ method: 'eggs', site: 'edgeville' })).toBe(true);
        expect(eggsInDruidTrip({ method: 'eggs', site: 'edgeville', lastTripEggs: 4 })).toBe(true);
        expect(eggsInDruidTrip({ method: 'eggs', site: 'edgeville', lastTripEggs: 0 })).toBe(false);
        expect(eggsInDruidTrip({ method: 'eggs', site: 'yanille' })).toBe(false);
        expect(eggsInDruidTrip({ method: 'eggs', site: undefined })).toBe(false);
        expect(eggsInDruidTrip({ method: 'snape', site: 'edgeville' })).toBe(false);
    });

    test('the loop walks further for an egg when no druid is free, and not at all once it has the want', () => {
        expect(druidTripEggDistance({ eggsHeld: 0, eggWant: 5, freeDruid: true })).toBe(DRUID_TRIP_EGG_DISTANCE);
        expect(druidTripEggDistance({ eggsHeld: 0, eggWant: 5, freeDruid: false })).toBe(DRUID_TRIP_EGG_IDLE_DISTANCE);
        expect(druidTripEggDistance({ eggsHeld: 5, eggWant: 5, freeDruid: false })).toBe(-1);
        expect(druidTripEggDistance({ eggsHeld: 0, eggWant: 0, freeDruid: false })).toBe(-1);
    });
});

describe('Edgeville re-entry after a danger exit', () => {
    test('the gate stop is Wilderness level 0, and the spot is in the Wilderness', () => {
        expect(druidWildLevel(EDGEVILLE_GATE_NORTH.x, EDGEVILLE_GATE_NORTH.z)).toBe(0);
        expect(druidWildLevel(EDGEVILLE_DRUID_SPOT.x, EDGEVILLE_DRUID_SPOT.z)).toBeGreaterThan(0);
    });

    test('a player who can attack at the druids is seen as such from the gate, as the trip checks it', () => {
        // The trip checks the threat as if the account stood at the druid spot: at the gate it is out of the Wilderness.
        const jackbank = { name: 'Jackbank', combatLevel: 125, x: 3126, z: 9928 };
        const atGate = { worldX: EDGEVILLE_GATE_NORTH.x, worldZ: EDGEVILLE_GATE_NORTH.z, combatLevel: 126 };
        expect(edgevilleDruidThreat(atGate, [jackbank], new Set())).toBeNull();
        expect(edgevilleDruidThreat({ ...atGate, worldX: EDGEVILLE_DRUID_SPOT.x, worldZ: EDGEVILLE_DRUID_SPOT.z }, [jackbank], new Set())).toMatchObject({ name: 'Jackbank' });
    });

    test('one site waits at the gate while the threat stays, a site list goes at once, and the wait has an end', () => {
        expect(edgevilleReentryStep({ threat: false, waited: 0, siteList: false })).toBe('enter');
        expect(edgevilleReentryStep({ threat: false, waited: 0, siteList: true })).toBe('enter');
        expect(edgevilleReentryStep({ threat: true, waited: 0, siteList: false })).toBe('wait');
        expect(edgevilleReentryStep({ threat: true, waited: EDGEVILLE_REENTRY_WAIT_TICKS - 1, siteList: false })).toBe('wait');
        expect(edgevilleReentryStep({ threat: true, waited: EDGEVILLE_REENTRY_WAIT_TICKS, siteList: false })).toBe('leave');
        expect(edgevilleReentryStep({ threat: true, waited: 0, siteList: true })).toBe('leave');
    });
});

describe('Ardougne tower Pick Lock', () => {
    test('a failed pick or a trap after the cursor asks for the next try at once', () => {
        const old = { text: 'You fail to pick the lock.', observationId: 4 };
        expect(pickLockOutcome([old], 4)).toBeNull();
        expect(pickLockOutcome([old, { text: 'You attempt to pick the lock.', observationId: 5 }], 4)).toBeNull();
        expect(pickLockOutcome([old, { text: 'You fail to pick the lock.', observationId: 5 }], 4)).toBe('failed');
        expect(pickLockOutcome([{ text: 'You have activated a trap on the lock.', observationId: 6 }], 4)).toBe('failed');
        expect(pickLockOutcome([{ text: 'You manage to pick the lock.', observationId: 6 }], 4)).toBeNull();
    });

    test('a missing Thieving level stops the tries', () => {
        expect(pickLockOutcome([{ text: 'You need level 46 Thieving to pick this lock.', tick: 10 }], 9)).toBe('blocked');
    });

    test('the cursor is the newest message', () => {
        expect(messageCursor([])).toBe(-Infinity);
        expect(messageCursor([{ observationId: 3 }, { observationId: 7 }, { tick: 5 }])).toBe(7);
    });

    test('the door gets about 16 waits of 5 ticks in all', () => {
        expect(ARDY_PICK_LOCK_TICKS).toBe(80);
    });
});
