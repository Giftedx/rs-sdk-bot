// The harralander of Heroes' Quest, for the lava eel's blamish oil: the Chaos druids of Taverley dungeon drop it on 1 of
// 20 kills. scripts/generated/quest-hero.ts hunts it on the way to the lava, because the druids stand between the
// dungeon ladder and the deep gate; scripts/route/hero-prep.ts hunts it before the quest for an account with no vial.
import type { Session } from '../../../core/src/inprocess';
import { runGenericCombatSession } from '../combat/melee-gather';
import { equipFirstOwned, prepMeleeTier, type QuestPrepHandle } from './prep-utils';

const HERB = { unf: 97, clean: 255, grimy: 205, vialWater: 227, vialEmpty: 229 } as const;
export const FALADOR_WATERPUMP = { x: 2949, z: 3381, level: 0 } as const;
/** The food an eat guard eats in the druid fights (combat/kit.ts PLAIN_FOOD), best first. */
export const DRUID_PLAIN_FOOD = [385, 373, 379, 329, 361, 333] as const;
/** The least food with which the hunt starts: with less the combat worker walks to its bank first. */
export const DRUID_FOOD_MIN = 5;

/** The loot the harralander hunt leaves. It takes each herb from irit up: herb-druids brews the banked ones for 2,500 to
 *  4,000 Herblore XP each, which its own farm makes in 100 ticks or more, and a pickup costs about 2. */
export const DRUID_IGNORE_NON_HARRA_IDS = [
    199, 201, // guam, marrentill
    231, 1617, 1619, 1621, 1623, 985, 987, // snape grass, uncuts, key halves
] as const;

/** Free slots at which the hunt stops to make room: at 1 the combat worker walks to its bank. */
const ROOM_MIN = 2;
/** The food kept when the hunt makes room. */
const ROOM_FOOD_KEEP = 3;

/** The pack slot to drop when the druid loot fills the pack: food above ROOM_FOOD_KEEP, the worst first. */
export function druidRoomDrop(pack: readonly { id: number; slot: number }[]): number | undefined {
    const food = pack.filter(i => (DRUID_PLAIN_FOOD as readonly number[]).includes(i.id));
    if (food.length <= ROOM_FOOD_KEEP) return undefined;
    return [...food].sort((a, b) => DRUID_PLAIN_FOOD.indexOf(b.id as 385) - DRUID_PLAIN_FOOD.indexOf(a.id as 385))[0]!.slot;
}

const hasHerb = (q: QuestPrepHandle) => q.has(HERB.clean) || q.has(HERB.grimy);

/**
 * Fights the Taverley druids until a harralander is in the pack, and ends beside them: the caller travels on. With
 * `finalBank`, for a caller with no teleport, the run ends at the Falador West bank. The
 * fight has no low cap, because an empty hunt that goes to the bank pays its travel twice (live DeadHaggis: 66 kills,
 * the bank, then 42 kills more).
 */
export async function huntHarralander(q: QuestPrepHandle, opts: { finalBank?: boolean } = {}): Promise<boolean> {
    await equipFirstOwned(q, prepMeleeTier(q, {}));
    const ignoreLootIds = q.has(HERB.vialWater) ? [...DRUID_IGNORE_NON_HARRA_IDS, HERB.vialWater] : [...DRUID_IGNORE_NON_HARRA_IDS];
    const free = () => 28 - q.inv().length;
    for (let round = 0; round < 12 && !hasHerb(q); round++) {
        const res = await runGenericCombatSession(q.s as Session as never, {
            target: 'taverley_druid',
            cap: 4000,
            maximum: 400,
            includeGlobalLoot: false,
            ignoreLootIds,
            stop: () => hasHerb(q) || free() <= ROOM_MIN,
            finalBank: opts.finalBank ?? false,
        });
        console.log(`HERO_HERB ${JSON.stringify({ round, herb: hasHerb(q), free: free(), detail: res.detail })}`);
        if (hasHerb(q)) break;
        const drop = free() <= ROOM_MIN ? druidRoomDrop(q.inv()) : undefined;
        if (drop === undefined) break;
        const before = q.inv().length;
        await q.s.direct({ type: 'dropItem', slot: drop, reason: 'druid loot room' });
        await q.waitUntil(() => q.inv().length < before, 4);
    }
    return hasHerb(q);
}

export async function fillVialAtFountain(q: QuestPrepHandle, fountainSpot: { x: number; z: number; level: number } = FALADOR_WATERPUMP): Promise<void> {
    await q.travel('to fountain for vial', { x: fountainSpot.x, z: fountainSpot.z, tol: 2 });
    for (let k = 0; k < 5 && !q.has(HERB.vialWater); k++) {
        await q.guard('fill vial');
        const water = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => l.id === 879 || l.id === 874 || /fountain|sink|pump|well/i.test(l.name ?? ''))
            .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
        if (water) await q.useOnLoc(HERB.vialEmpty, water);
        await q.waitUntil(() => q.has(HERB.vialWater), 8);
    }
    if (!q.has(HERB.vialWater)) await q.fail('failed to fill vial of water');
    await q.waitTicks(2);
}

/** Identifies the held harralander, fills an empty vial at `fountain` when given, and makes the unfinished potion. */
export async function brewHarralander(q: QuestPrepHandle, fountain?: { x: number; z: number; level: number }): Promise<boolean> {
    if (!q.has(HERB.clean) && q.has(HERB.grimy)) {
        const slot = q.slot(HERB.grimy);
        if (slot !== undefined) {
            await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'identify harralander' });
            await q.waitUntil(() => q.has(HERB.clean), 6);
        }
    }
    if (!q.has(HERB.clean)) return q.has(HERB.unf);
    if (!q.has(HERB.vialWater) && q.has(HERB.vialEmpty) && fountain) await fillVialAtFountain(q, fountain);
    for (let k = 0; k < 3 && q.has(HERB.vialWater) && !q.has(HERB.unf); k++) {
        await q.useOnItem(HERB.clean, HERB.vialWater);
        await q.waitUntil(() => q.has(HERB.unf), 6);
    }
    return q.has(HERB.unf);
}
