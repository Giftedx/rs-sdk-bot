import type { Gear } from '../../knowledge/src/gear';
import { loadGear } from '../../knowledge/src/gear-query';
import { countById } from './inventory-count';

const STANDARD_ARROW_RE = /^(bronze|iron|steel|mithril|adamant|rune)_arrow(_p)?$/;
const STANDARD_BOW_RE =
    /^(shortbow|longbow|oak_shortbow|oak_longbow|willow_shortbow|willow_longbow|maple_shortbow|maple_longbow|yew_shortbow|yew_longbow|magic_shortbow|magic_longbow)$/;

let cachedGear: readonly Gear[] | undefined;
function gearList(): readonly Gear[] {
    return (cachedGear ??= loadGear());
}

export function standardBowTiers(): { level: number; ids: number[] }[] {
    const byLevel = new Map<number, Gear[]>();
    for (const g of gearList()) {
        if (g.slot !== 'righthand' || !STANDARD_BOW_RE.test(g.debugname)) continue;
        const level = g.requires.skills.ranged ?? 1;
        byLevel.set(level, [...(byLevel.get(level) ?? []), g]);
    }
    return [...byLevel]
        .sort((a, b) => b[0] - a[0])
        .map(([level, bows]) => ({
            level,
            ids: bows.sort((a, b) => (a.attackRate ?? 4) - (b.attackRate ?? 4) || a.id - b.id).map((g) => g.id),
        }));
}

export function standardArrowTiers(): { level: number; id: number; strength: number }[] {
    return gearList()
        .filter((g) => g.slot === 'quiver' && STANDARD_ARROW_RE.test(g.debugname) && !g.debugname.endsWith('_p'))
        .sort((a, b) => b.bonuses.rangeStrength - a.bonuses.rangeStrength || a.id - b.id)
        .map((g) => ({ level: g.tier ?? 1, id: g.id, strength: g.bonuses.rangeStrength }));
}

export const GIANT_BOWS: readonly { level: number; ids: readonly number[] }[] = standardBowTiers();
export const GIANT_ARROWS: readonly { level: number; id: number }[] = standardArrowTiers().map(({ level, id }) => ({ level, id }));
export const GIANT_AMMO_RUN = 50;

const stockOf = (stock: readonly { id: number; count: number }[], id: number) =>
    countById(stock, id);

// Quest and gathering kits use the basic bows and shop arrows. Prefer the largest usable stack.
export const BOWS = [841, 839, 843, 845], ARROWS = [884, 886, 882], ARROWS_PER_KILL = 6;
export function rangedKit(owned: readonly { id: number; count: number }[], ranged = 99, minimum = ARROWS_PER_KILL): { bow: number; arrows: number } | null {
    let kit: { bow: number; arrows: number } | null = null;
    let bestCount = 0;
    for (const arrows of ARROWS) {
        const count = stockOf(owned, arrows);
        if (count < minimum || count <= bestCount) continue;
        // player_ranged.rs2 compares the ammunition tier with the bow, even at Ranged 99.
        const ammo = GIANT_ARROWS.find(a => a.id === arrows);
        if (!ammo) continue;
        const bow = BOWS.find(id => stockOf(owned, id) > 0 && GIANT_BOWS.some(b =>
            b.ids.includes(id) && ammo.level <= b.level && b.level <= ranged));
        if (bow !== undefined) { bestCount = count; kit = { bow, arrows }; }
    }
    return kit;
}

export function selectGiantBow(stock: readonly { id: number; count: number }[], ranged: number) {
    for (const tier of GIANT_BOWS) {
        if (tier.level <= ranged) {
            for (const id of tier.ids) if (stockOf(stock, id) > 0) return { id, level: tier.level };
        }
    }
    return undefined;
}

export function selectGiantArrows(stock: readonly { id: number; count: number }[], ranged: number, bowLevel: number) {
    const fires = GIANT_ARROWS.filter((a) => a.level <= Math.min(ranged, bowLevel) && stockOf(stock, a.id) > 0);
    return (fires.find((a) => stockOf(stock, a.id) >= GIANT_AMMO_RUN) ?? [...fires].sort((a, b) => stockOf(stock, b.id) - stockOf(stock, a.id))[0])?.id;
}
