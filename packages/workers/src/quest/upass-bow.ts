import { countById } from '../../../core/src/inventory-count';
import type { QuestInputLock } from '../../../core/src/sustain';

// quest_upass.rs2 locks input from throwing the doll through the temple collapse.
export const ibanCollapse: QuestInputLock = ({ player, gameMessages }, tick) =>
    player?.level === 1 && Math.abs(player.worldX - 2136) <= 10 && Math.abs(player.worldZ - 4647) <= 6 &&
    !!gameMessages?.some(m => m.type === 0 && m.tick <= tick && m.tick >= tick - 20 &&
        /^You throw the doll of Iban into the pit/i.test(m.text));

// The bow of the Underground Pass bridge shot. The guide rope takes a lit arrow from any worn weapon of category
// weapon_bow (upass_bridge.rs2 oldbridge_guiderope), and the hit roll uses only the Ranged level, so an owned bow does the
// job of the bought shortbow (841).
export const SHOP_BOW = 841;
export const PASS_ORBS = [1481, 1482, 1483, 1484] as const;
// upass_bridge.rs2:33-95: p_delay(0) + 5 forcewalk legs + p_delay(0) + p_delay(3) + bridge crossing (~25-28t).
export const BRIDGE_SHOT_TICKS = 35;
// quest_upass.rs2:111-118 [label,destroy_orboflight]: inv_del runs before p_delay(2); "cold shudder" prints after it.
export const ORB_FURNACE_DONE_RE = /cold shudder/i;
export function orbFurnaceDone(hasOrb: boolean, shuddersAfter: number, shuddersBefore: number): boolean {
    return !hasOrb && shuddersAfter > shuddersBefore;
}

// The two robes stay worn. The doll becomes the staff and the altar adds two rune stacks.
export function templeSpace(pack: readonly { id: number }[], equipped: number): number {
    const stacks = [554, 560].filter(id => !pack.some(i => i.id === id)).length;
    return Math.max(0, pack.length + equipped - 2 + stacks - 28);
}
// Shortbows and longbows with their Ranged level, best first.
export const BRIDGE_BOWS: readonly (readonly [id: number, ranged: number])[] = [
    [861, 50], [859, 50], [857, 40], [855, 40], [853, 30], [851, 30], [849, 20], [847, 20], [843, 5], [845, 5], [841, 1], [839, 1],
];

// The best bow of BRIDGE_BOWS that `has` reports and the Ranged level allows.
export function bridgeBow(has: (id: number) => boolean, ranged: number): number | undefined {
    return BRIDGE_BOWS.find(([id, level]) => ranged >= level && has(id))?.[0];
}

/** The arrows of a pass that is fought with the bow, best first. */
export const FIGHT_ARROWS: readonly number[] = [892, 884];

/**
 * What the hand of a pass fight takes when its bow has no arrow left: the arrows of the pack, else the melee weapon, else
 * nothing ('unwield', fists). An attack with an empty bow does no damage and gives no error. Undefined when the bow can
 * shoot, or when no bow is in the hand.
 */
export function emptyBowSwap(worn: readonly { id: number; slot: number }[], pack: readonly { id: number }[], melee: number | undefined): number | 'unwield' | undefined {
    if (worn.some(i => i.slot === 13) || !worn.some(i => i.slot === 3 && BRIDGE_BOWS.some(([id]) => id === i.id))) return undefined;
    return FIGHT_ARROWS.find(id => pack.some(i => i.id === id)) ?? melee ?? 'unwield';
}

// The sweep need with the shop bow replaced by the best owned bow, when the account owns no shop bow.
export function withOwnedBridgeBow(base: ReadonlyMap<number, number>, owned: readonly { id: number; count: number }[], ranged: number): Map<number, number> {
    const out = new Map(base);
    const holds = (id: number) => owned.some(i => i.id === id && i.count > 0);
    if (!out.has(SHOP_BOW) || holds(SHOP_BOW)) return out;
    const bow = bridgeBow(holds, ranged);
    if (bow === undefined) return out;
    out.delete(SHOP_BOW);
    out.set(bow, Math.max(1, out.get(bow) ?? 0));
    return out;
}

// The bridge shot rolls Ranged and each broken bridge rolls Agility with stat_random(level, 160, 300) (upass_bridge.rs2
// oldbridge_guiderope, upass_obstacles.rs2 upass_cross_bridge). From this current level no roll fails.
export const SURE_PASS_ROLL_LEVEL = 68;
export const ROPE_MISS_RE = /just misses the rope/i;
// A shot uses up the lit arrow, also a miss. Below the sure level a crossing takes spare arrows from the owned ones.
// Bench: extra:regicide-rope-miss.
export const BRIDGE_ARROWS = 5;
// Regicide crosses the bridge twice, and its journal stage 11 comes after the first crossing. A run that goes on there with
// one arrow must not buy a second: the seller stands by Seers Village.
export function withSpareBridgeArrows(base: ReadonlyMap<number, number>, owned: readonly { id: number; count: number }[], ranged: number, stage = 0): Map<number, number> {
    const out = new Map(base), arrow = 884;
    const kit = out.get(arrow);
    if (kit === undefined) return out;
    const need = stage >= 11 ? Math.min(1, kit) : kit;
    out.set(arrow, need);
    if (ranged >= SURE_PASS_ROLL_LEVEL) return out;
    const held = countById(owned, arrow);
    out.set(arrow, Math.max(need, Math.min(BRIDGE_ARROWS, held)));
    return out;
}

/** Shoots until the bridge is down and the bot is across. `light` wields a lit arrow, a new one for each shot. */
export async function shootBridge(ops: { across(): boolean; light(shot: number): Promise<void>; shoot(): Promise<void> }): Promise<number> {
    let shot = 0;
    while (!ops.across()) {
        await ops.light(++shot);
        await ops.shoot();
        if (!ops.across()) console.log(`ROPE missed shot ${shot}`);
    }
    return shot;
}
