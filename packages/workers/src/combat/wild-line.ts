// The attack line of the Wilderness, and the rules that keep an account on its safe side.
//
// Two players can fight only where the Wilderness level is at least the difference of their combat levels. So each stronger
// player has a line: south of it he can do nothing. A hunter of combat 126 waits beside an account of 92 until it steps over
// z 3784, and then a freeze spell holds it beside him. A flight that starts on the line is too late, so this one starts before.
import { wildLevel } from './survivability';

/** The ticks between the look that finds the hunter and the end of the walk: the look, the stop and one late frame. */
export const LINE_TICKS = 8;
/** The Prayer points and the part of the Hitpoints that a trip over the line needs. Protect from Melee stops the melee of the
 *  rival, and the server lets the account log out 10 seconds after the last hit that counts. */
export const ENTRY_PRAYER = 40, ENTRY_HP = 0.9;

/** The first z on which players whose combat levels differ by `gap` can fight. */
export const attackLineZ = (gap: number): number => 3520 + (Math.max(1, Math.abs(gap)) - 1) * 8;

export interface WildPlayer { readonly name: string; readonly x: number; readonly z: number; readonly combatLevel: number }

/**
 * The player for whom the account must leave now, or null. `north` is true while the account does not walk south.
 * Past his line each player counts. Before it a stronger one counts while the walk would bring the account over it.
 */
export function lineThreat(
    me: { readonly worldX: number; readonly worldZ: number; readonly combatLevel: number },
    others: readonly WildPlayer[], ours: ReadonlySet<string>, north = true,
): (WildPlayer & { line: number }) | null {
    if (!wildLevel(me.worldX, me.worldZ)) return null;
    let near: (WildPlayer & { line: number }) | null = null;
    for (const p of others) {
        if (ours.has(p.name.toLowerCase())) continue;
        const line = attackLineZ(p.combatLevel - me.combatLevel);
        const past = me.worldZ >= line && (p.z >= line || p.combatLevel > me.combatLevel);
        const soon = north && p.combatLevel > me.combatLevel && me.worldZ + 2 * LINE_TICKS >= line;
        if ((past || soon) && (!near || p.combatLevel > near.combatLevel)) near = { ...p, line };
    }
    return near;
}

/** Why the account may not walk over the line yet, or null. */
export const entryLack = (p: { hp: number; maxHp: number; prayer: number; basePrayer: number }): string | null =>
    p.hp < ENTRY_HP * p.maxHp ? `hp ${p.hp}/${p.maxHp}` : p.prayer < Math.min(ENTRY_PRAYER, p.basePrayer) ? `prayer ${p.prayer}/${p.basePrayer}` : null;
