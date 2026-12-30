// Multi-trip strict Blue Dragon ranged training to target Ranged 99 (Falador west bank <-> Taverley safespot).
// Usage: bun scripts/route/ranged-dragons.ts <account> [targetLevel=99] [KEEP_BONES=<n> AFTER_BONES=babies]
// AFTER_BONES=babies: with KEEP_BONES bones in hand the same trip goes on at the three baby dragons, to the end of the XP.
import { countById } from '../../packages/core/src/inventory-count';
import { isMeal, mealHeal } from '../../packages/core/src/meals';
import type { Session } from '../../packages/core/src/inprocess';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { rangedAmmoLeft } from '../../packages/workers/src/combat/open-board-kit';
import { ensureRangedRapidStyle, MAGIC_SHORTBOW_ID, runRangedDragonsCli, type HuntAfterBones } from '../../packages/workers/src/combat/ranged-dragons';
import { eatBetweenCasts } from '../../packages/workers/src/combat/survivability';
import type { CombatSession } from '../../packages/workers/src/combat/types';
import { equipBatchFastOrBot } from '../../packages/workers/src/combat/tick-combat';
import { runIkovGatherCombat } from './frem-ikov-misc-prep';

const BABY = { npc: 52, hitpoints: 50, bones: 534 } as const;
/** Ranged XP of a kill, and the iron arrows that it takes: 462 to 480 for 44 to 46 kills (extra:soft-target-baby-dragon). */
const BABY_XP = 5_000, BABY_ARROWS = 11;
/** The least pile that the hunt picks up: none while the arrows in hand cover the XP to go. A pickup into a full pack also costs a wear. */
export const babyArrowPile = (o: { carried: number; xpShort: number }): number =>
    o.carried >= Math.ceil(Math.max(0, o.xpShort) / BABY_XP + 1) * BABY_ARROWS ? 0 : 4;
/** One of them fights at a time (no multi-way combat), for at most 5 a hit. The usual floor of 36 sent a full trip home one kill short. */
const BABY_EAT_AT = 20;
/** The walk home of the trip stops below 35 Hitpoints (combatTrip, trip-kit.ts). Two hits of a baby dragon can still land on the way out. */
const HOME_HP = 45;
/** The hunt ends while the health and the meals in the pack together still reach HOME_HP. */
export const huntGoesHome = (o: { hp: number; pack: readonly { id: number; count: number }[] }): boolean => o.hp + mealHeal(o.pack) <= HOME_HP;
const health = (s: CombatSession) => s.sdk.getSkill('Hitpoints')?.level ?? 0;
/** Eats up to HOME_HP before the way home, with each meal that the pack holds. */
export async function healForHome(s: CombatSession): Promise<void> {
    for (let bites = 0; bites < 28 && health(s) < HOME_HP && !s.sdk.getState()?.player?.isDead; bites++) {
        const food = [...new Set(s.sdk.getInventory().map(i => i.id).filter(isMeal))];
        if (!food.length || !await eatBetweenCasts(s, { food, eatAt: HOME_HP - 1, timeoutTicks: 5, attempts: 2 })) break;
    }
}
/** The room of three south of the camp, away from the grown dragons. The way leads round the wall by its north door. */
const BABY_WAY = [{ x: 2895, z: 9792 }, { x: 2893, z: 9777 }, { x: 2896, z: 9766 }] as const;
const inBabyRoom = (n: { x: number; z: number }) => n.x >= 2885 && n.x <= 2908 && n.z >= 9757 && n.z <= 9778;

export const huntBabyDragons: HuntAfterBones = async (combat, o) => {
    const s = combat as Session, from = s.tick();
    const over = () => o.stop() || o.done() || !!s.sdk.getState()?.player?.isDead || huntGoesHome({ hp: health(combat), pack: s.sdk.getInventory() });
    if (over()) {
        await healForHome(combat);
        return { kills: 0, dropped: {} };
    }
    const way = await walkPath(await sessionWalker(s), BABY_WAY.map(p => ({ ...p, tol: 2 })), { stop: over });
    if (!way.ok && !over()) throw Error(`the way to the baby dragons failed: ${way.detail}`);
    console.log(`BABY_DRAGONS_WAY ${JSON.stringify({ ticks: s.tick() - from })}`);
    const spot = { ...BABY_WAY.at(-1)!, level: 0 };
    const pile = babyArrowPile({ carried: o.arrows.reduce((n, id) => n + countById(s.sdk.getInventory(), id) + countById(s.sdk.getEquipment(), id), 0), xpShort: o.xpShort() });
    const bones = !process.argv.includes('BABY_BONES=0');
    let kills = 0;
    const dropped: Record<number, number> = {};
    for (const arrow of o.arrows) {
        if (over()) break;
        const carried = () => s.sdk.getInventory().some(i => i.id === arrow), worn = () => s.sdk.getEquipment().some(e => e.slot === 13 && e.id === arrow);
        if (!carried() && !worn()) continue;
        const wear = [...(s.sdk.getEquipment().some(e => e.id === MAGIC_SHORTBOW_ID) ? [] : [MAGIC_SHORTBOW_ID]), ...(carried() ? [arrow] : [])];
        if (wear.length) await equipBatchFastOrBot(s as any, wear, { timeoutTicks: 6, stackIds: new Set([arrow]) });
        if (!await ensureRangedRapidStyle(combat, over)) throw Error('Rapid is not set at the baby dragons');
        kills += await runIkovGatherCombat(s, {
            inPlace: true, inPlaceStyle: 'ranged', stayAtEnd: true,
            bankTile: spot, spotTile: spot, label: 'baby-dragons', bankLabel: 'baby dragons',
            isTargetNpc: n => n.id === BABY.npc, inBounds: inBabyRoom, npcHitpoints: id => id === BABY.npc ? BABY.hitpoints : undefined,
            idleRecenterRadius: 4,
            arrowPile: pile, eatAt: BABY_EAT_AT,
            wantLootId: id => bones && id === BABY.bones, bury: BABY.bones,
            onMealDropped: id => { dropped[id] = (dropped[id] ?? 0) + 1; },
            nearFinalDrop: () => false,
            goalMet: () => over() || (rangedAmmoLeft(s.sdk.getEquipment()) < 1 && !carried()),
        }, s.tick() + 10_000);
    }
    await healForHome(combat);
    return { kills, dropped };
};

if (import.meta.main) {
    // A hosted bot has its own arguments in this file only (core/src/host.ts), not in the worker module.
    await runRangedDragonsCli(process.argv.slice(2), process.env, huntBabyDragons);
}
