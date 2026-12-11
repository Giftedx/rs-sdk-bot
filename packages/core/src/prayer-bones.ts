// The dragon bones an account must own to reach Prayer 99 by burying (the pray-finish stage).
import { XP_RATE } from './content-facts';
import { xpForLevel } from './xp-curve';

export const DRAGON_BONES = 536;
export const BIG_BONES = 532;
// bones.obj bone_exp is in tenths of an XP; stat_advance multiplies it by XP_RATE.
export const DRAGON_BONE_XP = (720 * XP_RATE) / 10;
export const BIG_BONE_XP = (150 * XP_RATE) / 10;

/**
 * Dragon bones for Prayer 99: the Prayer XP still short after the XP still to come (pendingXp, such as the Legends Quest
 * reward) and the owned big bones, in whole dragon bones. 0 when nothing is short.
 */
export function prayerBonesTarget(o: { prayerXp: number; pendingXp: number; bigBones: number }): number {
    const short = xpForLevel(99) - o.prayerXp - o.pendingXp - o.bigBones * BIG_BONE_XP;
    return short > 0 ? Math.ceil(short / DRAGON_BONE_XP) : 0;
}
