import { unwrapGuarded } from '../worker-execution';

// The prayer guard of a session (guard.ts) registers its hold here, by the session's SDK object. A loop that chooses
// and sends its own prayers holds the guard from its start to its stop: the PvP fight loop
// (packages/workers/src/pvp/fight.ts fightPlayer). While a hold is on, the guard sends no input.
// A prayer button toggles its prayer (content skill_prayer/scripts/prayers/*.rs2). Two senders that each turn on a
// prayer that their view shows off send two toggles, and the prayer goes off again.
type PrayerHold = () => { release(): void };
type PrayerProtect = (prayerIndex: number, mode?: 'steady') => { release(): void };
const sessionPrayers = new WeakMap<object, PrayerHold>();
const sessionProtects = new WeakMap<object, PrayerProtect>();
export const registerSessionPrayer = (sdk: object, hold: PrayerHold, protect?: PrayerProtect): void => {
    const key = unwrapGuarded(sdk);
    sessionPrayers.set(key, hold);
    if (protect) sessionProtects.set(key, protect);
};
export const unregisterSessionPrayer = (sdk: object): void => {
    const key = unwrapGuarded(sdk);
    sessionPrayers.delete(key);
    sessionProtects.delete(key);
    pulsing.delete(key);
};
export const hasSessionPrayerGuard = (sdk: object | null | undefined): boolean =>
    Boolean(sdk && typeof sdk === 'object' && sessionProtects.has(unwrapGuarded(sdk)));
export const holdSessionPrayer = (sdk: object): { release(): void } => sessionPrayers.get(unwrapGuarded(sdk))?.() ?? { release() {} };
// The tick of the guard's last own NPC attack (its re-attack after a flick). A pickup in that tick overwrites the
// attack's target, so the loot weave (packages/workers/src/combat/tick-combat.ts weaveCooldownTick) waits a tick.
const guardAttackTicks = new WeakMap<object, number>();
export const markGuardAttackSent = (sdk: object, tick: number): void => { guardAttackTicks.set(unwrapGuarded(sdk), tick); };
export const guardAttackSentAt = (sdk: object | null | undefined): number | undefined =>
    sdk && typeof sdk === 'object' ? guardAttackTicks.get(unwrapGuarded(sdk)) : undefined;
// While the guard pulses Protect from Melee (pulse.ts), the prayer is off between two attacks, and the attacks still do 0 damage.
const pulsing = new WeakSet<object>();
export const markPulseCover = (sdk: object, on: boolean): void => { const key = unwrapGuarded(sdk); if (on) pulsing.add(key); else pulsing.delete(key); };
/** The guard has Protect from Melee on at each attack of the NPCs that hit the player, also when the state shows it off. */
export const pulseCoversMelee = (sdk: object | null | undefined): boolean => Boolean(sdk && typeof sdk === 'object' && pulsing.has(unwrapGuarded(sdk)));
export const protectSessionPrayer = (sdk: object, prayerIndex: number, mode?: 'steady'): { release(): void } =>
    sessionProtects.get(unwrapGuarded(sdk))?.(prayerIndex, mode) ?? { release() {} };

export const MELEE_PROTECT_PRAYER = 14;
export const MELEE_PROTECT_LEVEL = 43;

export function canUseMeleeProtectFlick(prayerBaseLevel: number, offence: readonly number[], points: number): boolean {
    return prayerBaseLevel >= MELEE_PROTECT_LEVEL && offence.length > 0 && points > 4;
}

export interface MeleeProtectPrayerInput {
    protectOn: boolean;
    activeOffence: readonly number[];
    offence: readonly number[];
    points: number;
    needFlick: boolean;
}

/**
 * Three melee prayers with a flick inside the cap of 5 inputs a tick. The flick saves no point (prayer.rs2 prayer_drain):
 * - Always leaves Protect from Melee (14) active at tick end (<= 4 toggles, leaving +1 for interactNpc).
 * - On flick ticks with offence active, disables offence before PFM off->on; non-flick ticks re-enable missing offence.
 * - Drops offence below 5 prayer points while keeping Protect from Melee active and flickable.
 */
export function meleeProtectPrayerOps(i: MeleeProtectPrayerInput): { toggles: number[]; flicked: boolean } {
    if (i.points <= 0) return { toggles: [], flicked: false };
    if (!i.protectOn) return { toggles: [MELEE_PROTECT_PRAYER], flicked: false };
    const wantOffence = i.points > 4 && i.offence.length > 0;
    if (i.needFlick) {
        if (i.activeOffence.length > 0) {
            return { toggles: [...i.activeOffence, MELEE_PROTECT_PRAYER, MELEE_PROTECT_PRAYER], flicked: true };
        }
        const add = wantOffence ? i.offence : [];
        return { toggles: [MELEE_PROTECT_PRAYER, MELEE_PROTECT_PRAYER, ...add], flicked: true };
    }
    if (!wantOffence) {
        return i.activeOffence.length > 0 ? { toggles: [...i.activeOffence], flicked: false } : { toggles: [], flicked: false };
    }
    const missing = i.offence.filter(p => !i.activeOffence.includes(p));
    return missing.length > 0 ? { toggles: missing, flicked: false } : { toggles: [], flicked: false };
}

/**
 * Decide whether to flick on this tick, preferring off-swing ticks so Strength+Attack prayers stay active on every
 * 4-tick melee swing, at most 4 ticks after the last flick.
 */
export function meleeFlickDue(sinceFlick: number, lastHitTick: number | undefined, now: number, swingTicks = 4): boolean {
    const onSwingTick = lastHitTick !== undefined && (now - lastHitTick) % swingTicks === 0;
    return sinceFlick >= 4 || (sinceFlick >= 3 && !onSwingTick);
}
