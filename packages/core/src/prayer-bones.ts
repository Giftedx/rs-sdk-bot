// The dragon bones an account must own to reach Prayer 99 by burying (the pray-finish stage).
import { XP_RATE } from './content-facts';
import { xpForLevel } from './xp-curve';

export const DRAGON_BONES = 536;
export const BIG_BONES = 532;
// bones.obj bone_exp is in tenths of an XP; stat_advance multiplies it by XP_RATE.
export const DRAGON_BONE_XP = (720 * XP_RATE) / 10;
export const BIG_BONE_XP = (150 * XP_RATE) / 10;

/**
 * Prayer XP that each quest of the strict plan still pays, by its journal name: quest_priest.rs2:98, quest_grail.rs2:116,
 * priestperil.rs2:9, the three ghasts of Nature Spirit (ghast.rs2:132), and three of the four Legends' Quest rewards.
 */
export const QUEST_PRAYER_XP: Readonly<Record<string, number>> = {
    'The Restless Ghost': (11_250 * XP_RATE) / 10,
    'Holy Grail': (110_000 * XP_RATE) / 10,
    'Priest in Peril': (14_060 * XP_RATE) / 10,
    'Nature Spirit': (3 * 300 * XP_RATE) / 10,
    "Legends' Quest": 3 * 191_250,
};

/** Prayer XP still to come from quests. A quest that is not seen complete counts as open, so an unread journal asks for
 *  too few bones (pray-finish makes the rest) and never for hundreds. */
export function pendingQuestPrayerXp(flags: readonly { name: string; state: string }[] | null | undefined): number {
    const done = new Set((flags ?? []).filter(f => f.state === 'complete').map(f => questKey(f.name)));
    return Object.entries(QUEST_PRAYER_XP).reduce((sum, [name, xp]) => sum + (done.has(questKey(name)) ? 0 : xp), 0);
}
const questKey = (name: string) => name.toLowerCase().replace(/[^a-z ]/g, '').replace(/^the /, '');

/**
 * Dragon bones for Prayer 99: the Prayer XP still short after the XP still to come (pendingXp, such as the Legends Quest
 * reward) and the owned big bones, in whole dragon bones. 0 when nothing is short.
 */
export function prayerBonesTarget(o: { prayerXp: number; pendingXp: number; bigBones: number }): number {
    const short = xpForLevel(99) - o.prayerXp - o.pendingXp - o.bigBones * BIG_BONE_XP;
    return short > 0 ? Math.ceil(short / DRAGON_BONE_XP) : 0;
}
