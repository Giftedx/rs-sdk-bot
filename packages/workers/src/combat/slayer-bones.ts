// The bones of Slayer kills, buried in the cooldown of the next fight. Legends' Quest pays most of the last Prayer or
// Herblore levels. An account that gave its rewards to Herblore still lacks Prayer, and its Slayer kills drop the bones.
import { XP_RATE } from '../../../core/src/content-facts';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { questFlags } from '../../../core/src/quest-status';
import { isInputDelayed } from '../../../core/src/sustain';
import { xpForLevel } from '../../../core/src/xp-curve';
import type { Session } from '../../../core/src/inprocess';

/** Prayer XP of each bone a Slayer kill drops (bones.obj bone_exp, in tenths of an XP before the server's rate). */
export const SLAYER_BONE_XP: Readonly<Record<number, number>> = Object.fromEntries(
    ([[526, 45], [530, 45], [2859, 45], [3183, 50], [532, 150], [534, 300], [536, 720]] as const)
        .map(([id, tenths]) => [id, tenths * XP_RATE / 10]));

const boneXp = (items: readonly { id: number; count?: number }[]) =>
    items.reduce((sum, i) => sum + (SLAYER_BONE_XP[i.id] ?? 0) * (i.count ?? 1), 0);

/** Whether one more bone still pays: Prayer is short of 99 after the held bones, and no Legends' Quest reward is to come. */
export function slayerBonesPay(prayerXp: number, held: readonly { id: number; count?: number }[], legendsDone: boolean): boolean {
    return legendsDone && prayerXp + boneXp(held) < xpForLevel(99);
}

export interface SlayerBones {
    /** Whether this account buries bones now. */
    pay(): boolean;
    /** Takes the own bones beside the last kill. */
    take(): Promise<void>;
    /** Buries one held bone when no swing is lost: right after a swing, or with nothing to fight. True when it sent one. */
    bury(idle: boolean): boolean;
    /** The bones this hunt sent to bury. */
    buried(): number;
}

/** `reach` is how far the player walks for a bone. A kill lies beside the player, and big NPCs drop at their corner tile. */
export function slayerBones(s: Session, reach = 4): SlayerBones {
    const legendsDone = (questFlags(s.client) ?? []).some(f => /^legends'? quest$/i.test(f.name) && f.state === 'complete');
    const prayerXp = () => s.sdk.getSkill('Prayer')?.experience ?? Infinity;
    const pay = () => slayerBonesPay(prayerXp(), s.sdk.getInventory(), legendsDone);
    let buried = 0;
    return {
        pay,
        buried: () => buried,
        async take() {
            if (s.sdk.getInventory().length >= 28 || !pay()) return;
            const bone = (s.sdk.getState()?.groundItems ?? [])
                .filter(g => SLAYER_BONE_XP[g.id] !== undefined && g.reachable !== false && g.distance <= reach && canSessionLootGroundItem(s, g))
                .sort((a, b) => a.distance - b.distance)[0];
            if (bone) await s.bot.pickupItem(bone);
        },
        bury(idle) {
            const now = s.tick();
            if (isInputDelayed(s, now) || s.sdk.getState()?.dialog?.isOpen) return false;
            const swung = (s.sdk.getState()?.combatEvents ?? []).some(e => e.type === 'damage_dealt' && e.sourceType === 'player' && e.tick >= now - 1);
            if (!idle && !swung) return false;
            const bone = s.sdk.getInventory().find(i => SLAYER_BONE_XP[i.id] !== undefined);
            const op = bone?.optionsWithIndex?.find(o => /^bury$/i.test(o.text))?.opIndex;
            if (!bone || op === undefined || prayerXp() >= xpForLevel(99)) return false;
            void s.direct?.({ type: 'useInventoryItem', slot: bone.slot, optionIndex: op, reason: 'SDK' });
            buried++;
            return true;
        },
    };
}
