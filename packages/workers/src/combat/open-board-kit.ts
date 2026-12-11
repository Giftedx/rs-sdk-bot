// The weapon kit of a fight loop that reconciles its loadout: a bow when every melee board is complete and the Ranged
// board is open (packages/core/src/open-board-style.ts), else melee. The loop then sets the style with
// applyOpenBoardStyle, which keeps Accurate or Rapid on the bow.
import { applyOpenBoardStyle, openBoardFocus } from '../../../core/src/open-board-style';
import { waitUntil, type TickSource } from '../../../core/src/ticks';
import { isRangedWeapon, normalizeSkills, selectCombatLoadout, type GearCount, type GearSkillLevels, type QuestInput } from './gear';

// A trip starts with at least OPEN_RANGED_AMMO_MIN arrows and takes up to OPEN_RANGED_AMMO_CARRY from the bank. A live
// blue-dragon trip spent 485 iron arrows for 143,100 Ranged XP, about 295 XP an arrow.
export const OPEN_RANGED_AMMO_MIN = 50;
export const OPEN_RANGED_AMMO_CARRY = 500;

// True when the stock (pack, worn and, with the bank open, bank) holds a bow the Ranged level wields and at least
// OPEN_RANGED_AMMO_MIN arrows it fires, or as many thrown weapons.
export function openRangedKit(stock: readonly GearCount[], levels: GearSkillLevels, quests?: QuestInput): boolean {
    const l = selectCombatLoadout('ranged', stock, levels, quests, { arrowMinCount: OPEN_RANGED_AMMO_MIN, trainSkill: 'Ranged' });
    return !!l.worn.weapon && isRangedWeapon(l.worn.weapon) && l.ammoCount >= OPEN_RANGED_AMMO_MIN;
}

// 'ranged' when openBoardFocus picks the Ranged board for this stock, else 'melee'. These loops do not cast, so the
// Magic board is not offered.
export function openBoardLoadoutStyle(
    stock: readonly GearCount[],
    levels: GearSkillLevels,
    quests?: QuestInput,
    xp?: (skill: string) => number | undefined,
): 'melee' | 'ranged' {
    const lv = normalizeSkills(levels) as Record<string, number | undefined>;
    const level = (skill: string) => lv[skill.toLowerCase()] ?? 1;
    if (openBoardFocus(level, { ranged: true }, xp) !== 'ranged') return 'melee';
    return openRangedKit(stock, levels, quests) ? 'ranged' : 'melee';
}

// The reconcileCombatLoadout options for the style: a bow trip carries its arrows.
export function openBoardLoadoutOptions(style: 'melee' | 'ranged', meleeTrainSkill: string) {
    return style === 'ranged'
        ? { style, trainSkill: 'Ranged', ammo: OPEN_RANGED_AMMO_CARRY, ammoMin: OPEN_RANGED_AMMO_MIN }
        : { style, trainSkill: meleeTrainSkill };
}

type KitStyleSdk = Parameters<typeof applyOpenBoardStyle>[0];

// The open-board style for the weapon now wielded. The combat tab follows a weapon change a tick or more later, and the
// style indices of a bow and a sword differ, so it waits until the tab names the wielded weapon first.
export async function applyOpenBoardKitStyle(s: Omit<TickSource, 'sdk'> & { sdk: KitStyleSdk }, reason: string): Promise<number | undefined> {
    const wielded = () => ((s.sdk.getState() as { equipment?: readonly { slot: number; name?: string }[] } | null | undefined)?.equipment ?? []).find(i => i.slot === 3)?.name || 'Unarmed';
    if (!s.sdk.getState()?.combatStyle) return undefined;
    await waitUntil(s, () => {
        const tab = s.sdk.getState()?.combatStyle as { known?: boolean; weaponName?: string } | null | undefined;
        return !!tab?.known && tab.weaponName === wielded();
    }, { timeoutTicks: 8 });
    return applyOpenBoardStyle(s.sdk, reason);
}

// Ammunition left to fire: the quiver (wearpos 13), else a stack of thrown weapons; 0 for a bow with an empty quiver.
export function rangedAmmoLeft(equipment: readonly { slot: number; id?: number; name?: string; count: number }[]): number {
    const quiver = equipment.find(i => i.slot === 13);
    if (quiver) return quiver.count;
    const weapon = equipment.find(i => i.slot === 3);
    return weapon && !/bow/i.test(weapon.name ?? '') ? weapon.count : 0;
}
