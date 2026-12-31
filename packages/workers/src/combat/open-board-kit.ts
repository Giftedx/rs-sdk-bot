// The weapon kit of a fight loop that reconciles its loadout: a bow when every melee board is complete and the Ranged
// board is open (packages/core/src/open-board-style.ts), else melee. The loop then sets the style with
// applyOpenBoardStyle, which keeps Accurate or Rapid on the bow.
import { applyOpenBoardStyle, openBoardFocus, type StylePolicy } from '../../../core/src/open-board-style';
import { waitUntil, type TickSource } from '../../../core/src/ticks';
import { isRangedWeapon, normalizeSkills, selectCombatLoadout, type GearCount, type GearSkillLevels, type QuestInput } from './gear';

// A trip starts with at least OPEN_RANGED_AMMO_MIN arrows and takes up to OPEN_RANGED_AMMO_CARRY from the bank. A live
// blue-dragon trip spent 485 iron arrows for 143,100 Ranged XP, about 295 XP an arrow.
export const OPEN_RANGED_AMMO_MIN = 50;
export const OPEN_RANGED_AMMO_CARRY = 500;

// True when the stock (pack, worn and, with the bank open, bank) holds a bow the Ranged level wields and at least
// OPEN_RANGED_AMMO_MIN arrows it fires, or as many thrown weapons.
export function openRangedKit(stock: readonly GearCount[], levels: GearSkillLevels, quests?: QuestInput, arrows = OPEN_RANGED_AMMO_MIN): boolean {
    const l = selectCombatLoadout('ranged', stock, levels, quests, { arrowMinCount: arrows, trainSkill: 'Ranged' });
    return !!l.worn.weapon && isRangedWeapon(l.worn.weapon) && l.ammoCount >= arrows;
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

/** The arrows of a kind that last a whole hunt at 4 to 5 arrows a kill. A smaller stack of better arrows costs a bank visit. */
export const HUNT_AMMO_STACK = 200;

/** COMBAT_STYLE=defence trains Defence in the fight, although another melee board is open. */
export const stylePolicy = (env: Readonly<Record<string, string | undefined>>): StylePolicy => env.COMBAT_STYLE === 'defence' ? 'defence' : 'keep-open';

/** COMBAT_STYLE=ranged asks for the bow with no open Ranged board, for its speed. The bank that has no bow kit gives melee. */
export const asksForBow = (env: Readonly<Record<string, string | undefined>>): boolean => env.COMBAT_STYLE === 'ranged';

/** The least arrows of one kind that the kit takes: a stack for the whole hunt when the account has one. */
export const huntAmmoMin = (stock: readonly GearCount[], levels: GearSkillLevels, quests?: QuestInput): number =>
    openRangedKit(stock, levels, quests, HUNT_AMMO_STACK) ? HUNT_AMMO_STACK : OPEN_RANGED_AMMO_MIN;

// The reconcileCombatLoadout options for the style: a bow trip carries its arrows.
export function openBoardLoadoutOptions(style: 'melee' | 'ranged', meleeTrainSkill: string, ammoMin = OPEN_RANGED_AMMO_MIN) {
    return style === 'ranged'
        ? { style, trainSkill: 'Ranged', ammo: OPEN_RANGED_AMMO_CARRY, ammoMin }
        : { style, trainSkill: meleeTrainSkill };
}

type KitStyleSdk = Parameters<typeof applyOpenBoardStyle>[0];

// The open-board style for the weapon now wielded. The combat tab follows a weapon change a tick or more later, and the
// style indices of a bow and a sword differ, so it waits until the tab names the wielded weapon first.
export async function applyOpenBoardKitStyle(s: Omit<TickSource, 'sdk'> & { sdk: KitStyleSdk }, reason: string, policy: StylePolicy = 'keep-open'): Promise<number | undefined> {
    const wielded = () => ((s.sdk.getState() as { equipment?: readonly { slot: number; name?: string }[] } | null | undefined)?.equipment ?? []).find(i => i.slot === 3)?.name || 'Unarmed';
    if (!s.sdk.getState()?.combatStyle) return undefined;
    await waitUntil(s, () => {
        const tab = s.sdk.getState()?.combatStyle as { known?: boolean; weaponName?: string } | null | undefined;
        return !!tab?.known && tab.weaponName === wielded();
    }, { timeoutTicks: 8 });
    return applyOpenBoardStyle(s.sdk, reason, policy);
}

// Ammunition left to fire: the quiver (wearpos 13), else a stack of thrown weapons; 0 for a bow with an empty quiver.
export function rangedAmmoLeft(equipment: readonly { slot: number; id?: number; name?: string; count: number }[]): number {
    const quiver = equipment.find(i => i.slot === 13);
    if (quiver) return quiver.count;
    const weapon = equipment.find(i => i.slot === 3);
    return weapon && !/bow/i.test(weapon.name ?? '') ? weapon.count : 0;
}
