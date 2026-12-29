// Pure queries over knowledge/gear.json (wearable requirements, weighted scoring, slot ranking, bonus sums).
import type { Bonus, Gear, Skill } from './gear';
import { BONUSES } from './gear';
import { loadGearCatalog } from './runtime-catalog';

export const loadGear = (): Gear[] => loadGearCatalog() as Gear[];
export const MAXED: Record<Skill, number> = { attack: 99, strength: 99, defence: 99, ranged: 99, magic: 99, slayer: 99, agility: 99 };

// combat.dbrow lists spear (controlled, defensive), polearm (no accurate) and whip (no aggressive) styles.
export function weaponSupportsTrainSkill(item: Gear, trainSkill?: string, allowSharedXp = false): boolean {
    if (!trainSkill || item.slot !== 'righthand') return true;
    const target = trainSkill.trim().toLowerCase();
    if (/\bspear\b/i.test(item.name)) return target !== 'attack' && target !== 'strength' && target !== 'all-melee';
    if (/\bhalberd\b/i.test(item.name)) return target !== 'attack' && target !== 'all-melee';
    if (item.debugname === 'abyssal_whip') return (target !== 'strength' || allowSharedXp) && target !== 'all-melee';
    return true;
}

export function canWear(g: Gear, levels: Partial<Record<Skill, number>>, quests: ReadonlySet<string> | null): boolean {
    for (const [s, n] of Object.entries(g.requires.skills)) if ((levels[s as Skill] ?? 1) < n!) return false;
    return !g.requires.quest || !quests || quests.has(g.requires.quest);
}

export const score = (g: Gear, weights: Partial<Record<Bonus, number>>) => Object.entries(weights).reduce((n, [k, w]) => n + (g.bonuses[k as Bonus] ?? 0) * w!, 0);

export function best(gear: readonly Gear[], slot: string, weights: Partial<Record<Bonus, number>>, levels: Partial<Record<Skill, number>> = MAXED, quests: ReadonlySet<string> | null = null, all = false): Gear[] {
    return gear.filter(g => g.slot === slot && (all || (!g.staffOnly && canWear(g, levels, quests)))).sort((a, b) => score(b, weights) - score(a, weights) || a.id - b.id);
}

export function sumBonuses(items: readonly Gear[]): Record<Bonus, number> {
    const sum = Object.fromEntries(BONUSES.map(b => [b, 0])) as Record<Bonus, number>;
    for (const g of items) for (const b of BONUSES) sum[b] += g.bonuses[b];
    return sum;
}
