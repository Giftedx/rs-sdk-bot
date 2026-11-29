// Memoized rev-289 gear, shop, and skill-tool catalogs plus wearability, training-style, and shop-gate predicates.
import type { Gear, Skill } from '../../../knowledge/src/gear';
import { SHOP_GATES } from '../../../knowledge/src/shops';
import { canWear, loadGear } from '../../../knowledge/src/gear-query';
import { loadItems, loadShops, loadSkillTools } from '../../../knowledge/src/runtime-catalog';
import {
    normalizeCompletedQuests,
    normalizeSkills,
    type GearSkillLevels,
    type GearSkillName,
    type QuestInput,
    type ShopSource,
} from './model';

const EXCLUDED_DEBUG_RE = /^macro_|^xmas_yoyoworn$|^ikov_bootsoflightnessworn$|^death_spikedboots$|^flowers_waterfall|^trollromance_rare_flower$/;

let cachedGear: Gear[] | undefined;
let cachedGearById: Map<number, Gear> | undefined;
let cachedGearBySlot: Map<string, Gear[]> | undefined;
let cachedGearByName: Map<string, number> | undefined;
let cachedShopsById: Map<number, ShopSource[]> | undefined;

export interface SkillToolRow {
    id: number;
    wieldAttack?: number | null;
    paramLevelrequire?: number | null;
    woodcuttingLevel?: number | null;
    miningLevel?: number | null;
}

let cachedSkillTools: { axes: SkillToolRow[]; pickaxes: SkillToolRow[] } | undefined;

export function skillTools(): { axes: SkillToolRow[]; pickaxes: SkillToolRow[] } {
    return cachedSkillTools ??= loadSkillTools() as unknown as { axes: SkillToolRow[]; pickaxes: SkillToolRow[] };
}

export function gearCatalog(): readonly Gear[] {
    if (cachedGear) return cachedGear;
    cachedGear = loadGear().filter(g => !g.staffOnly && !EXCLUDED_DEBUG_RE.test(g.debugname));
    cachedGearById = new Map(cachedGear.map(g => [g.id, g]));
    cachedGearBySlot = new Map<string, Gear[]>();
    for (const g of cachedGear) {
        let list = cachedGearBySlot.get(g.slot);
        if (!list) { list = []; cachedGearBySlot.set(g.slot, list); }
        list.push(g);
    }
    return cachedGear;
}

export function gearCatalogBySlot(slot: string): readonly Gear[] {
    gearCatalog();
    return cachedGearBySlot!.get(slot) ?? [];
}

export function gearById(id: number): Gear | undefined {
    gearCatalog();
    return cachedGearById!.get(id);
}

/** The gear item id of a name ("Bronze sword", "bronze_sword") or numeric id string, or undefined. Not gear: undefined. */
export function gearIdByName(name: string | number): number | undefined {
    if (typeof name === 'number') return gearById(name) ? name : undefined;
    const key = name.trim().toLowerCase().replace(/_/g, ' ');
    if (/^\d+$/.test(key)) return gearById(Number(key)) ? Number(key) : undefined;
    if (!cachedGearByName) {
        cachedGearByName = new Map();
        for (const g of gearCatalog()) {
            for (const k of [g.name.toLowerCase(), g.debugname.toLowerCase().replace(/_/g, ' ')]) {
                if (!cachedGearByName.has(k)) cachedGearByName.set(k, g.id);
            }
        }
    }
    return cachedGearByName.get(key);
}

export function shopCatalog(): ReadonlyMap<number, readonly ShopSource[]> {
    if (cachedShopsById) return cachedShopsById;
    const items = loadItems();
    const shops = loadShops();
    const byDebug = new Map(items.map(i => [i.debugname, i]));
    const out = new Map<number, ShopSource[]>();
    for (const shop of shops) {
        if (/^(skill_guide_|smithing_|crafting_make_)|_free$/.test(shop.inv)) continue;
        const gate = SHOP_GATES[shop.inv];
        for (const row of shop.stock) {
            if (row.count <= 0) continue;
            const item = byDebug.get(row.item);
            if (!item) continue;
            const entry: ShopSource = {
                shop: shop.inv,
                file: shop.file,
                itemDebugName: row.item,
                itemId: item.id,
                stock: row.count,
                restockTicks: row.restockTicks,
                cost: item.cost ?? 1,
                ...(gate ?? {}),
            };
            const list = out.get(item.id);
            if (list) list.push(entry);
            else out.set(item.id, [entry]);
        }
    }
    cachedShopsById = out;
    return out;
}

export function canWearGear(item: Gear, levels?: GearSkillLevels, quests?: QuestInput): boolean {
    if (item.staffOnly || EXCLUDED_DEBUG_RE.test(item.debugname)) return false;
    const skillMap = normalizeSkills(levels);
    const done = normalizeCompletedQuests(quests);
    return canWear(item, skillMap as Partial<Record<Skill, number>>, done);
}

// Weapon attack-style availability from combat.dbrow:
// - spears (weapon_spear_table) have only controlled and defensive styles.
// - halberds (weapon_polearm_table) have controlled, aggressive, and defensive (no single-skill Attack).
export function weaponSupportsTrainSkill(item: Gear, trainSkill?: string): boolean {
    if (!trainSkill || item.slot !== 'righthand') return true;
    const target = trainSkill.trim().toLowerCase();
    if (target === 'hitpoints' || target === 'defence' || target === 'ranged' || target === 'magic') return true;
    if (/\bspear\b/i.test(item.name)) return target !== 'attack' && target !== 'strength' && target !== 'all-melee';
    if (/\bhalberd\b/i.test(item.name)) return target !== 'attack' && target !== 'all-melee';
    return true;
}

/** True when the account can buy at the shop: its quest, skill and quest-point gates. Unknown quest points count as 0. */
export function shopAccessible(
    shop: ShopSource,
    skills: Partial<Record<GearSkillName, number>>,
    done: Set<string>,
    allowedShops?: readonly string[],
    questPoints?: number,
): boolean {
    if (allowedShops && !allowedShops.includes(shop.shop)) return false;
    if (shop.requiresQuest && !done.has(shop.requiresQuest)) return false;
    if (shop.requiresSkill && (skills[shop.requiresSkill.skill.toLowerCase() as GearSkillName] ?? 1) < shop.requiresSkill.level) return false;
    if (shop.requiresQuestPoints && (questPoints ?? 0) < shop.requiresQuestPoints) return false;
    return true;
}
