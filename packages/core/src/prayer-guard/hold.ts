import { unwrapGuarded } from '../worker-execution';

// The prayer guard of a session (guard.ts) registers its hold here, by the session's SDK object. A loop that chooses
// and sends its own prayers holds the guard from its start to its stop: the PvP fight loop
// (packages/workers/src/pvp/fight.ts fightPlayer). While a hold is on, the guard sends no input.
// A prayer button toggles its prayer (content skill_prayer/scripts/prayers/*.rs2). Two senders that each turn on a
// prayer that their view shows off send two toggles, and the prayer goes off again.
type PrayerHold = () => { release(): void };
/** `steady` keeps the prayer on. A question is asked at the start of each guard tick, before the guard turns the prayer off. */
export type ProtectMode = 'steady' | (() => boolean);
type PrayerProtect = (prayerIndex: number, mode?: ProtectMode) => { release(): void };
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
// The guard clears the mark at the start of each tick and sets it only when it can put the prayer on.
const pulsing = new WeakSet<object>();
export const markPulseCover = (sdk: object, on: boolean): void => { const key = unwrapGuarded(sdk); if (on) pulsing.add(key); else pulsing.delete(key); };
/** The guard has Protect from Melee on at each attack of the NPCs that hit the player, also when the state shows it off. */
export function pulseCoversMelee(sdk: object | null | undefined): boolean {
    if (!sdk || typeof sdk !== 'object' || !pulsing.has(unwrapGuarded(sdk))) return false;
    // A reader can run before the guard in a tick, so the mark can be one tick old. The state of this tick decides.
    const st = (sdk as { getState?: () => any }).getState?.();
    return (st?.prayers?.prayerPoints ?? 0) > 0 && st?.player?.delayed !== true;
}
// A fight that names the points its protection still needs. The guard spends the points above them on the Strength and Attack
// prayers of the own swings. Without a name the boost stops at half of the Prayer level.
const boostReserves = new WeakMap<object, (() => number)[]>();
export function boostSessionPrayer(sdk: object, reserve: () => number): { release(): void } {
    const key = unwrapGuarded(sdk), scopes = boostReserves.get(key) ?? [];
    boostReserves.set(key, scopes);
    scopes.push(reserve);
    return { release() { const at = scopes.indexOf(reserve); if (at >= 0) scopes.splice(at, 1); } };
}
export const boostReserve = (sdk: object): number | null => boostReserves.get(unwrapGuarded(sdk))?.at(-1)?.() ?? null;
/** `protect`: the points that the protection of the whole fight took at worst. `after`: the points for the way to the next refill. */
export const fightReserve = (protect: number, after: number, healthPercent: number | null | undefined): number =>
    after + Math.ceil(protect * (healthPercent ?? 100) / 100);
export const protectSessionPrayer = (sdk: object, prayerIndex: number, mode?: ProtectMode): { release(): void } =>
    sessionProtects.get(unwrapGuarded(sdk))?.(prayerIndex, mode) ?? { release() {} };
