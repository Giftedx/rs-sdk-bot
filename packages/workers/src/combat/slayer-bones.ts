// The bones of Slayer kills, buried in the cooldown of the next fight. Legends' Quest pays most of the last Prayer or
// Herblore levels. An account that gave its rewards to Herblore still lacks Prayer, and its Slayer kills drop the bones.
import { XP_RATE } from '../../../core/src/content-facts';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { questFlags } from '../../../core/src/quest-status';
import { isInputDelayed } from '../../../core/src/sustain';
import { waitTicks } from '../../../core/src/ticks';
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

/** Prayer XP a tick of the bone yard, the method that ends Prayer 99 (extra:bone-yard-prayer). */
const YARD_XP_PER_TICK = 32;
/** How far a bone pays the walk: a run goes 2 tiles a tick there and back, and the bury takes a tick. A far bone can lie behind a long way round. */
export const slayerBoneReach = (id: number): number =>
    Math.min(6, Math.floor((SLAYER_BONE_XP[id] ?? 0) / YARD_XP_PER_TICK) - 1);
/** The bone falls this many ticks after the Slayer XP of its kill. */
const BONE_FALL_TICKS = 2;

export interface SlayerBones {
    /** Whether this account buries bones now. */
    pay(): boolean;
    /** Takes the nearest own bone that pays when no swing is lost: right after a swing, or with nothing to fight. True when it went for one. */
    take(idle: boolean): Promise<boolean>;
    /** Waits for the bone of the last kill of a task, and takes it when it pays that wait. */
    last(): Promise<void>;
    /** Buries one held bone when no swing is lost: right after a swing, or with nothing to fight. True when it sent one. */
    bury(idle: boolean): boolean;
    /** The bones this hunt sent to bury. */
    buried(): number;
}

export function slayerBones(s: Session): SlayerBones {
    const legendsDone = (questFlags(s.client) ?? []).some(f => /^legends'? quest$/i.test(f.name) && f.state === 'complete');
    const prayerXp = () => s.sdk.getSkill('Prayer')?.experience ?? Infinity;
    const pay = () => slayerBonesPay(prayerXp(), s.sdk.getInventory(), legendsDone);
    let buried = 0;
    let buriedAt = -Infinity;
    const missed = new Map<string, number>();
    const swung = () => (s.sdk.getState()?.combatEvents ?? []).some(e => e.type === 'damage_dealt' && e.sourceType === 'player' && e.tick >= s.tick() - 1);
    const nearest = () => (s.sdk.getState()?.groundItems ?? [])
        .filter(g => SLAYER_BONE_XP[g.id] !== undefined && g.reachable !== false && g.distance <= slayerBoneReach(g.id)
            && (missed.get(`${g.x},${g.z}`) ?? 0) <= s.tick() && canSessionLootGroundItem(s, g))
        .sort((a, b) => a.distance - b.distance)[0];
    const take = async (idle: boolean) => {
        if (!idle && !swung() || s.sdk.getInventory().length >= 28 || isInputDelayed(s, s.tick()) || s.sdk.getState()?.dialog?.isOpen) return false;
        const bone = nearest();
        if (!bone || !pay()) return false;
        const at = s.tick();
        const r = await s.bot.pickupItem(bone);
        if (!r.success) missed.set(`${bone.x},${bone.z}`, s.tick() + 20);
        return s.tick() !== at;
    };
    return {
        pay,
        buried: () => buried,
        take,
        async last() {
            if (!pay()) return;
            const until = s.tick() + BONE_FALL_TICKS;
            while (s.tick() < until) await waitTicks(s, 1);
            await take(true);
        },
        bury(idle) {
            const now = s.tick();
            // The pack still shows the bone on the tick after the click.
            if (now - buriedAt < 2 || isInputDelayed(s, now) || s.sdk.getState()?.dialog?.isOpen) return false;
            if (!idle && !swung()) return false;
            const bone = s.sdk.getInventory().find(i => SLAYER_BONE_XP[i.id] !== undefined);
            const op = bone?.optionsWithIndex?.find(o => /^bury$/i.test(o.text))?.opIndex;
            if (!bone || op === undefined || prayerXp() >= xpForLevel(99)) return false;
            void s.direct?.({ type: 'useInventoryItem', slot: bone.slot, optionIndex: op, reason: 'SDK' });
            buried++;
            buriedAt = now;
            return true;
        },
    };
}
