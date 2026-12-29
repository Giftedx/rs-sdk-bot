// Prayer guard: turns protection and attack prayers on when they help, and off when they do not.
//
// Each active prayer drains on every tick, from the tick that turns it on (skill_prayer/scripts/prayer.rs2:33-36
// prayer_drain, engine Player.ts softtimer). A flick, which turns the active prayers off and on in one tick, saves no
// point, and three prayers drain three times as fast as one. Only ticks with the prayer off save points: a long melee
// hunt takes the pulse of prayer-guard/pulse.ts.
//
// A prayer button closes every open window (skill_prayer/scripts/prayers/*.rs2:2, if_close), clears the pending
// interaction (p_clearpendingaction) and clears the weak queue, which holds a skill batch (engine Player.ts
// closeModal). The guard therefore sends a prayer input only at these times:
// - Right before an input of the script that starts an action. The script's input comes after the prayer inputs in
//   the same tick, so the prayer inputs cancel nothing.
// - In a tick with no window open and no interaction pending.
// - In a tick with an attack pending. The guard then sends the same attack again after the prayer inputs.
// At every other time the prayer stays on: a window is open, or an interaction that is
// not an attack runs and the script sends no input.
//
// A script that sends its own prayer input chooses the prayers: from then on the guard turns no prayer on or off, and
// only sends its flicks. A script that turns one prayer off and on in one tick has its own flick: the
// guard then sends nothing more in that session.
//
// A loop that sets its prayers in each tick holds the guard for its whole run (prayer-guard/hold.ts): the PvP fight
// loop. The guard then sends no input. Without the hold, a flick of three prayers leaves some off for one tick, the
// loop turns them on, and the second tick of the flick turns them on too: two toggles, and the prayer is off. The
// guard's inputs also count toward the 5 inputs that the server reads in a tick, and the loop's last inputs then wait
// for the next tick.

export type { AttackStyle, GuardSession, Hunter, PrayerGuardOptions, PrayerGuardStats, PrayerIntent } from './prayer-guard/types';
export { assessThreat, attackTarget, findAttackerNpc, meleeGap, npcDead, QUIET_MARGIN, QuietHunters, rivalPlayer, RivalStyles, wildernessLevel } from './prayer-guard/threats';
export { afterToggle, areExclusivePrayers, believedPrayers, chooseWantedPrayers, intendToggle, prayerLevelOf, PROTECT, protectByStyle, weakNpc } from './prayer-guard/choice';
export { actionClosesChatModal, IDLE_TICKS, NEUTRAL, levelUpDialog } from './prayer-guard/interactions';
export { startPrayerGuard } from './prayer-guard/guard';
export { createProtectPulse, protectPulse } from './prayer-guard/pulse';
export type { MeleeProtectPrayerInput } from './prayer-guard/hold';
export {
    canUseMeleeProtectFlick,
    guardAttackSentAt,
    hasSessionPrayerGuard,
    holdSessionPrayer,
    markGuardAttackSent,
    MELEE_PROTECT_LEVEL,
    MELEE_PROTECT_PRAYER,
    meleeFlickDue,
    meleeProtectPrayerOps,
    protectSessionPrayer,
    pulseCoversMelee,
} from './prayer-guard/hold';
