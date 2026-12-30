// The harralander of Heroes' Quest, for the lava eel's blamish oil: the Chaos druids of Taverley dungeon drop it on 1 of
// 20 kills. scripts/generated/quest-hero.ts hunts it on the way to the lava, because the druids stand between the
// dungeon ladder and the deep gate; scripts/route/hero-prep.ts hunts it before the quest for an account with no vial.
import type { Session } from '../../../core/src/inprocess';
import { plainMealIds } from '../../../core/src/meals';
import { countById } from '../../../core/src/inventory-count';
import { reservedHerbLoot } from '../bank-artisan/herblore-recipes';
import { runGenericCombatSession } from '../combat/melee-gather';
import { equipFirstOwned, prepMeleeTier, type QuestPrepHandle } from './prep-utils';

const HERB = { unf: 97, clean: 255, grimy: 205, vialWater: 227, vialEmpty: 229 } as const;
export const FALADOR_WATERPUMP = { x: 2949, z: 3381, level: 0 } as const;
/** The least food with which the hunt starts: with less the combat worker walks to its bank first. */
export const DRUID_FOOD_MIN = 5;

/** The loot the harralander hunt leaves. It takes each herb from irit up: herb-druids brews the banked ones for 2,500 to
 *  4,000 Herblore XP each, which its own farm makes in 100 ticks or more, and a pickup costs about 2. */
export const DRUID_IGNORE_NON_HARRA_IDS = [
    199, 201, // guam, marrentill
    231, 1617, 1619, 1621, 1623, 985, 987, // snape grass, uncuts, key halves
] as const;

/** Free slots at which the hunt stops to make room: at 1 the combat worker walks to its bank, about 290 ticks there and
 *  back, and it deposits the vial of water. */
const ROOM_MIN = 2;
/** The druid loot that takes a slot for each piece, the first to drop first. */
const SLOT_LOOT = [203, 209, 213, 211, 215, 217, 207, 219] as const;
/** The druid runes: a kind that is not in the pack takes a slot. */
const RUNE_LOOT = [561, 563, 556] as const;

/** The pack slot to drop when the druid loot fills the pack: food above DRUID_FOOD_MIN, the worst first. With fewer
 *  than ROOM_MIN free slots and no such food, a herb. */
export function druidRoomDrop(pack: readonly { id: number; slot: number }[]): number | undefined {
    const meals = plainMealIds(), food = pack.filter(i => meals.includes(i.id));
    if (food.length > DRUID_FOOD_MIN) {
        return [...food].sort((a, b) => meals.indexOf(b.id) - meals.indexOf(a.id))[0]!.slot;
    }
    if (28 - pack.length >= ROOM_MIN) return undefined;
    for (const id of SLOT_LOOT) {
        const herb = pack.find(i => i.id === id);
        if (herb) return herb.slot;
    }
    return undefined;
}

/** The loot that a hunt with no room left leaves: each piece that takes a new slot, except the harralander. */
export function druidLeanIgnore(pack: readonly { id: number }[]): number[] {
    return [...DRUID_IGNORE_NON_HARRA_IDS, HERB.vialWater, ...SLOT_LOOT, ...RUNE_LOOT.filter(id => !pack.some(i => i.id === id))];
}

/** The loot that the hunt leaves at its start. HERB_RESERVE names the guam and marrentill of later quests, and the hunt takes those. */
export function druidIgnore(pack: readonly { id: number; count?: number }[]): number[] {
    const wanted = reservedHerbLoot(id => countById(pack, id));
    return [...DRUID_IGNORE_NON_HARRA_IDS.filter(id => !wanted.includes(id)), ...(pack.some(i => i.id === HERB.vialWater) ? [HERB.vialWater] : [])];
}

const hasHerb = (q: QuestPrepHandle) => q.has(HERB.clean) || q.has(HERB.grimy);

/**
 * Fights the Taverley druids until a harralander is in the pack, and ends beside them: the caller travels on. With
 * `finalBank`, for a caller with no teleport, the run ends at the Falador West bank. The
 * fight has no low cap, because an empty hunt that goes to the bank pays its travel twice (live DeadHaggis: 66 kills,
 * the bank, then 42 kills more). A full pack does not end it: the hunt drops spare food, then leaves all other loot.
 */
export async function huntHarralander(q: QuestPrepHandle, opts: { finalBank?: boolean } = {}): Promise<boolean> {
    await equipFirstOwned(q, prepMeleeTier(q, {}));
    const free = () => 28 - q.inv().length;
    for (let round = 0; round < 12 && !hasHerb(q); round++) {
        for (let slot = free() <= ROOM_MIN ? druidRoomDrop(q.inv()) : undefined; slot !== undefined; slot = free() <= ROOM_MIN ? druidRoomDrop(q.inv()) : undefined) {
            const before = q.inv().length;
            await q.s.direct({ type: 'dropItem', slot, reason: 'druid loot room' });
            await q.waitUntil(() => q.inv().length < before, 4);
            if (q.inv().length >= before) break;
        }
        const lean = free() <= ROOM_MIN;
        const res = await runGenericCombatSession(q.s as Session as never, {
            target: 'taverley_druid',
            cap: 4000,
            maximum: 400,
            includeGlobalLoot: false,
            ignoreLootIds: lean ? druidLeanIgnore(q.inv()) : druidIgnore(q.inv()),
            stop: () => hasHerb(q) || (!lean && free() <= ROOM_MIN),
            finalBank: opts.finalBank ?? false,
        });
        console.log(`HERO_HERB ${JSON.stringify({ round, lean, herb: hasHerb(q), free: free(), detail: res.detail })}`);
        if (lean || free() > ROOM_MIN) break;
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
