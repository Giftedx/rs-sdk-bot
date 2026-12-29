// The Ectofuntus beside Port Phasmatys (area_port_phasmatys/scripts/ectofuntus.rs2, bone_grinder.rs2): a bone ground into a pot
// and a bucket of slime give four times the Prayer XP of the burial. The grinder keeps its bone in a varp of the player, and
// no quest, level or toll stands before it, so no other player can take the place.
import { XP_RATE } from '../../../core/src/content-facts';

export const POT = 1931;
export const BUCKET = 1925;
export const SLIME = 4286;

export interface EctoBone { bone: number; meal: number; xp: number }

/** The bones that a run of this account can own (port_phasmatys.enum ahoy_grinder_bones, _bonemeal and _worship_xp), best first:
 *  the order in which the Ectofuntus takes the pots. The bones of Ape Atoll and of Tai Bwo Wannai are quest items here. */
export const ECTO_BONES: readonly EctoBone[] = [
    { bone: 536, meal: 4261, xp: (2_880 * XP_RATE) / 10 },
    { bone: 534, meal: 4260, xp: (1_200 * XP_RATE) / 10 },
    { bone: 532, meal: 4257, xp: (600 * XP_RATE) / 10 },
    { bone: 530, meal: 4256, xp: (212 * XP_RATE) / 10 },
    { bone: 526, meal: 4255, xp: (180 * XP_RATE) / 10 },
];
/** ectofuntus.rs2 pays four times what the burial of the same bone pays. */
const BURY_SHARE = 1 / 4;

export type Count = (id: number) => number;

/** The bones and pots of bonemeal that `count` holds, best first. A pot cannot be buried. */
const pool = (count: Count): { xp: number; bury: number }[] => ECTO_BONES.flatMap(b => [
    ...Array.from({ length: count(b.meal) }, () => ({ xp: b.xp, bury: 0 })),
    ...Array.from({ length: count(b.bone) }, () => ({ xp: b.xp, bury: b.xp * BURY_SHARE })),
]);

/** The fewest worships that, with the burial of the other bones, give `shortXp`; every bone when they cannot. */
export function worshipsNeeded(shortXp: number, count: Count): number {
    if (shortXp <= 0) return 0;
    const bones = pool(count);
    for (let n = 0; n < bones.length; n++) {
        const xp = bones.reduce((sum, b, i) => sum + (i < n ? b.xp : b.bury), 0);
        if (xp >= shortXp) return n;
    }
    return bones.length;
}

/** The bones, buckets and pots of a full pack, with four slots for the coins and the teleport out. A pot is free again after each worship. */
export const ECTO_LOADS = 9, ECTO_POTS = 6;
/** The bones to take from the bank for `shortXp`, best first: those that worship it, and one more, whose burial can spare a worship. */
export function bonesToTake(shortXp: number, count: Count): { id: number; amount: number }[] {
    const meals = ECTO_BONES.flatMap(b => Array.from({ length: count(b.meal) }, () => b.xp));
    const bones = ECTO_BONES.flatMap(b => Array.from({ length: count(b.bone) }, () => b));
    let short = shortXp - meals.reduce((sum, xp) => sum + xp, 0), n = 0;
    for (; short > 0 && n < bones.length; n++) short -= bones[n]!.xp;
    const taken = n ? bones.slice(0, Math.min(n + 1, Math.max(0, ECTO_LOADS - meals.length))) : [];
    return ECTO_BONES.map(b => ({ id: b.bone, amount: taken.filter(t => t.bone === b.bone).length })).filter(r => r.amount > 0);
}

export type EctoPlace = 'cellar' | 'loft' | 'ground';
export type EctoMove = 'fill' | 'grind' | 'worship' | 'to-cellar' | 'to-loft' | 'to-ground' | 'bury' | 'done' | 'no-pot' | 'no-bucket';

export function ectoPlace(p: { worldX: number; worldZ: number; level: number }): EctoPlace {
    return p.worldZ > 6_400 ? 'cellar' : p.level === 1 ? 'loft' : 'ground';
}

/** At the temple or in its cellar: a stopped run goes on there with its pack. */
export const atEctofuntus = (p: { worldX: number; worldZ: number }): boolean =>
    p.worldX >= 3_645 && p.worldX <= 3_700 && (p.worldZ >= 3_505 && p.worldZ <= 3_535 || p.worldZ >= 9_870 && p.worldZ <= 9_905);

/** The next move for the pack `count` with `shortXp` left. Each floor is left when its work for the pack is done. */
export function ectoMove(place: EctoPlace, count: Count, shortXp: number): EctoMove {
    const worships = worshipsNeeded(shortXp, count), slime = count(SLIME);
    const meals = ECTO_BONES.reduce((n, b) => n + count(b.meal), 0), bones = ECTO_BONES.reduce((n, b) => n + count(b.bone), 0);
    if (place === 'cellar') return slime < worships && count(BUCKET) > 0 ? 'fill' : 'to-ground';
    if (place === 'loft') return meals < worships && count(POT) > 0 && bones > 0 ? 'grind' : 'to-ground';
    if (!worships) return shortXp > 0 && bones > 0 ? 'bury' : 'done';
    if (meals > 0 && slime > 0) return 'worship';
    if (!slime) return count(BUCKET) > 0 ? 'to-cellar' : 'no-bucket';
    return count(POT) > 0 ? 'to-loft' : 'no-pot';
}
